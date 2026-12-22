//! One request budget for matching, browsing and background collection downloads.
//!
//! VNDB allows 200 requests in five minutes. Background work spreads its requests out and leaves a part of them for
//! people: a page someone is waiting for goes ahead at once.
use std::{collections::VecDeque, future::Future, sync::Mutex, time::Duration};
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
}
static BUDGET: Mutex<Budget> = Mutex::new(Budget::new());
impl Budget {
    const fn new() -> Self {
        Self { sent: VecDeque::new(), people: 0 }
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
struct Waiting<'a>(&'a Mutex<Budget>);
impl<'a> Waiting<'a> {
    fn new(budget: &'a Mutex<Budget>) -> Self {
        budget.lock().unwrap_or_else(|e| e.into_inner()).people += 1;
        Self(budget)
    }
}
impl Drop for Waiting<'_> {
    fn drop(&mut self) {
        self.0.lock().unwrap_or_else(|e| e.into_inner()).people -= 1;
    }
}
async fn acquire(budget: &Mutex<Budget>, spacing: Duration) -> Instant {
    let person = asked_for();
    let _waiting = person.then(|| Waiting::new(budget));
    loop {
        let now = Instant::now();
        let turn = budget.lock().unwrap_or_else(|e| e.into_inner()).take(now, spacing, person);
        match turn {
            Ok(()) => return now,
            Err(next) => tokio::time::sleep_until(next).await,
        }
    }
}
pub(crate) async fn wait(spacing: Duration) {
    // Provider fixtures explicitly use zero spacing; they do not consume the live budget.
    if !spacing.is_zero() {
        acquire(&BUDGET, spacing).await;
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::Arc;
    const SPACING: Duration = Duration::from_millis(1600);

    #[tokio::test(start_paused = true)]
    async fn background_requests_share_spacing_and_leave_no_trace_when_given_up() {
        let budget = Arc::new(Mutex::new(Budget::new()));
        let start = acquire(&budget, SPACING).await;
        let waiting = budget.clone();
        let given_up = tokio::spawn(async move { for_someone(acquire(&waiting, SPACING)).await });
        given_up.abort();
        let _ = given_up.await;
        assert_eq!(budget.lock().unwrap().people, 0);
        let tasks: Vec<_> = (0..3)
            .map(|_| {
                let budget = budget.clone();
                tokio::spawn(async move { acquire(&budget, SPACING).await })
            })
            .collect();
        let mut starts = vec![start];
        for task in tasks {
            starts.push(task.await.unwrap());
        }
        starts.sort();
        assert!(starts.windows(2).all(|two| two[1] - two[0] >= SPACING));
    }
    #[tokio::test(start_paused = true)]
    async fn a_page_someone_waits_for_goes_ahead_of_a_long_download() {
        let budget = Arc::new(Mutex::new(Budget::new()));
        let downloads = budget.clone();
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
                acquire(&budget, SPACING).await;
            }
        })
        .await;
        assert!(start.elapsed() <= AT_ONCE * 5, "{:?}", start.elapsed());
        assert!(download.await.unwrap() >= Duration::from_secs(500));
        // Never more than VNDB allows, however busy it gets.
        let start = Instant::now();
        for_someone(async {
            for _ in 0..380 {
                acquire(&budget, SPACING).await;
            }
        })
        .await;
        assert!(start.elapsed() >= WINDOW);
    }
}
