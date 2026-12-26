//! One request budget for matching, browsing and background collection downloads.
//!
//! VNDB allows 200 requests in five minutes. Background work spreads its requests out and leaves a part of them for
//! people: a page someone is waiting for goes ahead at once.
use std::{
    collections::VecDeque,
    future::Future,
    sync::{Mutex, MutexGuard},
    time::Duration,
};
use tokio::time::Instant;

const WINDOW: Duration = Duration::from_secs(300);
const EVERYONE: usize = 190;
const BACKGROUND: usize = 150;
/// Between two requests of a page someone is waiting for.
const AT_ONCE: Duration = Duration::from_millis(150);

tokio::task_local! {
    static ASKED_FOR: ();
}
/// Do this as something a person is waiting for. Tasks started from it are background work again.
pub(crate) async fn for_someone<F: Future>(work: F) -> F::Output {
    ASKED_FOR.scope((), work).await
}
pub(crate) fn asked_for() -> bool {
    ASKED_FOR.try_with(|_| ()).is_ok()
}

struct Budget {
    sent: VecDeque<Instant>,
    /// Requests of people that wait for their turn.
    people: usize,
    /// When someone who does not step aside last asked for a turn or took one.
    others: Option<Instant>,
}
struct Gate {
    budget: Mutex<Budget>,
    /// Background work queues here and goes in the order it came. Otherwise a long download, which asks again as soon
    /// as it has been served, could keep matching waiting until it is done.
    background: tokio::sync::Mutex<()>,
}
static GATE: Gate = Gate::new();
impl Gate {
    const fn new() -> Self {
        Self { budget: Mutex::new(Budget::new()), background: tokio::sync::Mutex::const_new(()) }
    }
    fn budget(&self) -> MutexGuard<'_, Budget> {
        self.budget.lock().unwrap_or_else(|e| e.into_inner())
    }
}
impl Budget {
    const fn new() -> Self {
        Self { sent: VecDeque::new(), people: 0, others: None }
    }
    /// Take a turn, or say when to ask again.
    fn take(&mut self, now: Instant, spacing: Duration, person: bool) -> Result<(), Instant> {
        while self.sent.front().is_some_and(|at| now.duration_since(*at) >= WINDOW) {
            self.sent.pop_front();
        }
        let (gap, limit) = if person { (AT_ONCE.min(spacing), EVERYONE) } else { (spacing, BACKGROUND) };
        let mut next = self.sent.back().map_or(now, |last| *last + gap);
        if self.sent.len() >= limit {
            next = next.max(self.sent[self.sent.len() - limit] + WINDOW);
        }
        if !person && self.people > 0 {
            next = next.max(now + AT_ONCE);
        }
        if next > now {
            return Err(next);
        }
        self.sent.push_back(now);
        Ok(())
    }
}
/// Counts a waiting person, also when the request is given up.
struct Waiting<'a>(&'a Gate);
impl<'a> Waiting<'a> {
    fn new(gate: &'a Gate) -> Self {
        gate.budget().people += 1;
        Self(gate)
    }
}
impl Drop for Waiting<'_> {
    fn drop(&mut self) {
        self.0.budget().people -= 1;
    }
}
async fn acquire(gate: &Gate, spacing: Duration) -> Instant {
    gate.budget().others = Some(Instant::now());
    let turn = queue(gate, spacing).await;
    gate.budget().others = Some(turn);
    turn
}
async fn queue(gate: &Gate, spacing: Duration) -> Instant {
    let person = asked_for();
    let _waiting = person.then(|| Waiting::new(gate));
    let _queued = if person { None } else { Some(gate.background.lock().await) };
    loop {
        let now = Instant::now();
        let turn = gate.budget().take(now, spacing, person);
        match turn {
            Ok(()) => return now,
            Err(next) => tokio::time::sleep_until(next).await,
        }
    }
}
pub(crate) async fn wait(spacing: Duration) {
    // Provider fixtures explicitly use zero spacing; they do not consume the live budget.
    if !spacing.is_zero() {
        acquire(&GATE, spacing).await;
    }
}
/// For work that nobody misses for a while: it lets others go first as long as they keep asking, but not forever.
/// Once `wanted` says that someone waits for it after all, it goes like any other.
async fn aside(gate: &Gate, spacing: Duration, wanted: impl Fn() -> bool) -> Instant {
    let patience = Instant::now() + spacing * 20;
    // Before anyone has asked, they may be about to: Core has just started.
    gate.budget().others.get_or_insert_with(Instant::now);
    while !wanted() {
        let now = Instant::now();
        let quiet = gate.budget().others.is_none_or(|at| now.duration_since(at) >= spacing * 3);
        if quiet || now >= patience {
            return queue(gate, spacing).await;
        }
        tokio::time::sleep(spacing / 4).await;
    }
    acquire(gate, spacing).await
}
pub(crate) async fn wait_aside(spacing: Duration, wanted: impl Fn() -> bool) {
    if !spacing.is_zero() {
        aside(&GATE, spacing, wanted).await;
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::{
        atomic::{AtomicUsize, Ordering},
        Arc,
    };
    const SPACING: Duration = Duration::from_millis(1600);

    #[tokio::test(start_paused = true)]
    async fn background_requests_share_spacing_and_leave_no_trace_when_given_up() {
        let gate = Arc::new(Gate::new());
        let start = acquire(&gate, SPACING).await;
        let waiting = gate.clone();
        let given_up = tokio::spawn(async move { for_someone(acquire(&waiting, SPACING)).await });
        given_up.abort();
        let _ = given_up.await;
        assert_eq!(gate.budget().people, 0);
        let tasks: Vec<_> = (0..3)
            .map(|_| {
                let gate = gate.clone();
                tokio::spawn(async move { acquire(&gate, SPACING).await })
            })
            .collect();
        let mut starts = vec![start];
        for task in tasks {
            starts.push(task.await.unwrap());
        }
        starts.sort();
        assert!(starts.windows(2).all(|two| two[1] - two[0] >= SPACING));
    }
    // On the runtime Core uses, where whoever is woken last runs first.
    #[tokio::test(flavor = "multi_thread", worker_threads = 4)]
    async fn matching_takes_turns_with_a_long_download() {
        const SHORT: Duration = Duration::from_millis(10);
        let gate = Arc::new(Gate::new());
        let served = Arc::new(AtomicUsize::new(0));
        let (downloads, count) = (gate.clone(), served.clone());
        let download = tokio::spawn(async move {
            loop {
                acquire(&downloads, SHORT).await;
                count.fetch_add(1, Ordering::SeqCst);
                // The answer, after which it asks for the next one.
                tokio::time::sleep(SHORT / 5).await;
            }
        });
        let mine = gate.clone();
        let matching = tokio::spawn(async move {
            for _ in 0..30 {
                acquire(&mine, SHORT).await;
            }
        });
        tokio::time::timeout(Duration::from_secs(20), matching).await.expect("never got a turn").unwrap();
        download.abort();
        let served = served.load(Ordering::SeqCst);
        assert!(served <= 32, "the download went {served} times in 30 turns");
    }
    #[tokio::test(start_paused = true)]
    async fn what_nobody_misses_lets_others_go_first_but_gets_its_turn() {
        let gate = Arc::new(Gate::new());
        let nobody = || false;
        // Alone it goes as fast as any other, after a moment for those who start at the same time.
        aside(&gate, SPACING, nobody).await;
        let start = Instant::now();
        for _ in 0..3 {
            aside(&gate, SPACING, nobody).await;
        }
        assert_eq!(start.elapsed(), SPACING * 3);
        let theirs = gate.clone();
        let busy = tokio::spawn(async move {
            for _ in 0..60 {
                acquire(&theirs, SPACING).await;
                tokio::time::sleep(SPACING / 8).await;
            }
        });
        tokio::time::sleep(SPACING / 2).await;
        let start = Instant::now();
        aside(&gate, SPACING, nobody).await;
        assert!(start.elapsed() >= SPACING * 20 && start.elapsed() <= SPACING * 23, "{:?}", start.elapsed());
        // Someone opens the page while it waits.
        let start = Instant::now();
        aside(&gate, SPACING, || start.elapsed() >= SPACING * 2).await;
        assert!(start.elapsed() <= SPACING * 5, "{:?}", start.elapsed());
        assert!(!busy.is_finished());
        busy.abort();
    }
    #[tokio::test(start_paused = true)]
    async fn a_page_someone_waits_for_goes_ahead_of_a_long_download() {
        let gate = Arc::new(Gate::new());
        let downloads = gate.clone();
        let download = tokio::spawn(async move {
            let start = Instant::now();
            for _ in 0..400 {
                acquire(&downloads, SPACING).await;
            }
            start.elapsed()
        });
        // Long after the background share is used up.
        tokio::time::sleep(Duration::from_secs(290)).await;
        let start = Instant::now();
        for_someone(async {
            for _ in 0..5 {
                acquire(&gate, SPACING).await;
            }
        })
        .await;
        assert!(start.elapsed() <= AT_ONCE * 5, "{:?}", start.elapsed());
        assert!(download.await.unwrap() >= Duration::from_secs(500));
        // Never more than VNDB allows, however busy it gets.
        let start = Instant::now();
        for_someone(async {
            for _ in 0..380 {
                acquire(&gate, SPACING).await;
            }
        })
        .await;
        assert!(start.elapsed() >= WINDOW);
    }
}
