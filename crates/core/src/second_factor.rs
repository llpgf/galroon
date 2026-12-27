//! The code from the owner's phone that a sign-in from outside needs besides the password (TOTP, RFC 6238: SHA-1,
//! six digits, thirty seconds, which is what every authenticator app reads).
//!
//! The secret sits in `settings` beside the password. Backups keep neither ([`crate::backup`]), so a restored
//! collection has no second factor and cannot be opened from outside until the owner sets one up again.
#[cfg(test)]
use crate::db;
use ring::{hmac, rand::SecureRandom};
use rusqlite::{params, Connection, OptionalExtension};
type R<T> = Result<T, String>;
const SECRET: &str = "second_factor.secret";
/// Shown to the owner but not yet proven to be on the phone.
const PENDING: &str = "second_factor.pending";
/// The newest thirty seconds a code was accepted for: a code that was read over a shoulder does not work again.
const USED: &str = "second_factor.used";
const WRONG: &str = "second_factor.wrong";
const LOCKED_UNTIL: &str = "second_factor.locked_until";
const STEP: i64 = 30;
/// Only someone who already has the password gets this far, so a few slips are the owner's and more are not.
const FREE_TRIES: i64 = 5;
const LOCK: i64 = 15 * 60;
const LONGEST_LOCK: i64 = 24 * 60 * 60;

fn sql<T>(r: rusqlite::Result<T>) -> R<T> {
    r.map_err(|e| e.to_string())
}
fn read(c: &Connection, key: &str) -> R<Option<String>> {
    sql(c.query_row("SELECT value FROM settings WHERE key=?1", [key], |r| r.get(0)).optional())
}
fn number(c: &Connection, key: &str) -> R<i64> {
    Ok(read(c, key)?.and_then(|v| v.parse().ok()).unwrap_or(0))
}
fn write(c: &Connection, key: &str, value: &str) -> R<()> {
    sql(c.execute(
        "INSERT INTO settings(key,value) VALUES(?1,?2) ON CONFLICT(key) DO UPDATE SET value=excluded.value",
        params![key, value],
    ))?;
    Ok(())
}
fn code(secret: &[u8], step: i64) -> String {
    let key = hmac::Key::new(hmac::HMAC_SHA1_FOR_LEGACY_USE_ONLY, secret);
    let tag = hmac::sign(&key, &step.to_be_bytes());
    let tag = tag.as_ref();
    let at = usize::from(tag[tag.len() - 1] & 15);
    let value = u32::from_be_bytes([tag[at] & 0x7f, tag[at + 1], tag[at + 2], tag[at + 3]]);
    format!("{:06}", value % 1_000_000)
}
/// The thirty seconds `given` belongs to: now, or the ones beside it for a phone whose clock is a little off.
fn matching_step(secret: &[u8], given: &str, now: i64) -> Option<i64> {
    let given: String = given.chars().filter(|c| !c.is_whitespace()).collect();
    if given.len() != 6 || !given.bytes().all(|b| b.is_ascii_digit()) {
        return None;
    }
    let step = now.div_euclid(STEP);
    [step, step - 1, step + 1].into_iter().find(|step| code(secret, *step) == given)
}
pub fn configured(c: &Connection) -> R<bool> {
    Ok(read(c, SECRET)?.is_some())
}
/// A new secret for the phone. The one in use keeps working until this one is confirmed.
pub fn start(c: &Connection) -> R<String> {
    let mut secret = [0; 20];
    ring::rand::SystemRandom::new().fill(&mut secret).map_err(|_| "No secure random numbers available")?;
    write(c, PENDING, &hex::encode(secret))?;
    Ok(crate::lan_tls::base32(&secret))
}
/// `otpauth://` address that an authenticator app reads from a picture.
pub fn address(key: &str) -> String {
    format!("otpauth://totp/Galroon?secret={key}&issuer=Galroon&algorithm=SHA1&digits=6&period=30")
}
pub fn confirm(c: &mut Connection, given: &str, now: i64) -> R<()> {
    let pending = read(c, PENDING)?.ok_or("Run 'owner second-factor start' first")?;
    let secret = hex::decode(&pending).map_err(|_| "The new key is damaged; start again")?;
    let step = matching_step(&secret, given, now).ok_or(
        "That code does not match. Check that the phone's clock is right and enter the newest code.",
    )?;
    let tx = sql(c.transaction())?;
    write(&tx, SECRET, &pending)?;
    write(&tx, USED, &step.to_string())?;
    sql(tx.execute("DELETE FROM settings WHERE key IN (?1,?2,?3)", [PENDING, WRONG, LOCKED_UNTIL]))?;
    // Whoever signed in with the old phone signs in again with the new one.
    sql(tx.execute("UPDATE sessions SET revoked=1 WHERE role=?1", [crate::access::REMOTE_ROLE]))?;
    sql(tx.commit())
}
/// Spends a code. Call it only after the password was right: the lock below is then out of a stranger's reach, so
/// nobody can keep the owner out by guessing.
pub fn spend(c: &Connection, given: &str, now: i64) -> R<()> {
    let secret = read(c, SECRET)?.ok_or(crate::say::SECOND_FACTOR_NEEDED)?;
    if now < number(c, LOCKED_UNTIL)? {
        return Err(crate::say::TOO_MANY_CODES.into());
    }
    let secret = hex::decode(secret).map_err(|_| crate::say::SECOND_FACTOR_NEEDED)?;
    match matching_step(&secret, given, now).filter(|step| number(c, USED).is_ok_and(|used| *step > used)) {
        Some(step) => {
            write(c, USED, &step.to_string())?;
            sql(c.execute("DELETE FROM settings WHERE key IN (?1,?2)", [WRONG, LOCKED_UNTIL]))?;
            Ok(())
        }
        None => {
            let wrong = number(c, WRONG)? + 1;
            write(c, WRONG, &wrong.to_string())?;
            if wrong >= FREE_TRIES {
                let wait = (LOCK << (wrong - FREE_TRIES).min(10)).min(LONGEST_LOCK);
                write(c, LOCKED_UNTIL, &(now + wait).to_string())?;
            }
            Err(crate::say::REMOTE_SIGN_IN_FAILED.into())
        }
    }
}
/// The picture a phone reads, drawn with block letters for a terminal. Two rows of squares make one line.
#[cfg(unix)]
pub fn terminal_picture(text: &str) -> R<String> {
    let qr = qrcodegen::QrCode::encode_text(text, qrcodegen::QrCodeEcc::Medium)
        .map_err(|_| "The address is too long for a picture")?;
    let (edge, mut out) = (2, String::new());
    // Light squares are drawn and dark ones left out, so it reads on the usual dark terminal.
    let light = |x: i32, y: i32| !qr.get_module(x, y);
    for y in (-edge..qr.size() + edge).step_by(2) {
        for x in -edge..qr.size() + edge {
            out.push(match (light(x, y), light(x, y + 1)) {
                (true, true) => '█',
                (true, false) => '▀',
                (false, true) => '▄',
                (false, false) => ' ',
            });
        }
        out.push('\n');
    }
    Ok(out)
}
#[cfg(test)]
pub(crate) fn code_for_test(c: &Connection, now: i64) -> String {
    code(&hex::decode(read(c, SECRET).unwrap().unwrap()).unwrap(), now.div_euclid(STEP))
}
#[cfg(test)]
pub(crate) fn enable_for_test(c: &mut Connection) {
    start(c).unwrap();
    let pending = hex::decode(read(c, PENDING).unwrap().unwrap()).unwrap();
    // Confirmed with an earlier code, so the current one is still unused.
    let earlier = db::now() - 10 * STEP;
    confirm(c, &code(&pending, earlier.div_euclid(STEP)), earlier).unwrap();
}

#[cfg(test)]
mod tests {
    use super::*;
    fn catalog() -> (tempfile::TempDir, crate::App) {
        let t = tempfile::tempdir().unwrap();
        let app = crate::initialize(t.path().join("state")).unwrap();
        (t, app)
    }
    #[test]
    fn codes_are_those_of_rfc_6238() {
        for (time, wanted) in [
            (59, "287082"),
            (1111111109, "081804"),
            (1111111111, "050471"),
            (1234567890, "005924"),
            (2000000000, "279037"),
            (20000000000, "353130"),
        ] {
            assert_eq!(code(b"12345678901234567890", time / STEP), wanted);
        }
    }
    #[test]
    fn a_new_key_counts_only_after_the_phone_proves_it() {
        let (_t, app) = catalog();
        let mut c = app.db.lock().unwrap();
        let now = 1_800_000_000;
        assert!(confirm(&mut c, "123456", now).unwrap_err().contains("start"));
        let key = start(&c).unwrap();
        assert_eq!(key.len(), 32);
        assert!(!configured(&c).unwrap());
        assert_eq!(spend(&c, "123456", now).unwrap_err(), crate::say::SECOND_FACTOR_NEEDED.text);
        let first = hex::decode(read(&c, PENDING).unwrap().unwrap()).unwrap();
        for wrong in ["", "12345", "abcdef", "1234567", "１２３４５６"] {
            assert!(confirm(&mut c, wrong, now).is_err());
        }
        confirm(&mut c, &code(&first, now / STEP), now).unwrap();
        assert!(configured(&c).unwrap());
        // Looking at a new key does not take the old phone out of service.
        start(&c).unwrap();
        spend(&c, &code(&first, now / STEP + 1), now).unwrap();
    }
    #[test]
    fn a_code_works_once_and_only_around_its_time() {
        let (_t, app) = catalog();
        let mut c = app.db.lock().unwrap();
        let now = 1_800_000_015;
        start(&c).unwrap();
        let secret = hex::decode(read(&c, PENDING).unwrap().unwrap()).unwrap();
        let at = |offset: i64| code(&secret, now / STEP + offset);
        confirm(&mut c, &at(-1), now).unwrap();
        assert!(spend(&c, &at(-1), now).is_err(), "the code that confirmed the phone is spent");
        assert!(spend(&c, &at(-2), now).is_err());
        assert!(spend(&c, &at(2), now).is_err());
        let spaced = format!("{} {}", &at(0)[..3], &at(0)[3..]);
        spend(&c, &spaced, now).unwrap();
        assert!(spend(&c, &at(0), now).is_err());
        spend(&c, &at(1), now).unwrap();
        assert!(spend(&c, &at(0), now).is_err(), "nothing older than the last one");
    }
    #[test]
    fn wrong_codes_lock_for_longer_each_time_and_a_right_one_clears_it() {
        let (_t, app) = catalog();
        let c = app.db.lock().unwrap();
        let secret = [7; 20];
        write(&c, SECRET, &hex::encode(secret)).unwrap();
        let mut now = 1_800_000_000;
        let wrong = |c: &Connection, now: i64| {
            let bad = (0..).map(|n| format!("{n:06}")).find(|v| matching_step(&secret, v, now).is_none());
            spend(c, &bad.unwrap(), now).unwrap_err()
        };
        for _ in 0..FREE_TRIES {
            assert_eq!(wrong(&c, now), crate::say::REMOTE_SIGN_IN_FAILED.text);
        }
        for wait in [LOCK, 2 * LOCK, 4 * LOCK] {
            // A right code waits too.
            assert_eq!(
                spend(&c, &code(&secret, now / STEP), now).unwrap_err(),
                crate::say::TOO_MANY_CODES.text
            );
            assert_eq!(wrong(&c, now + wait - 1), crate::say::TOO_MANY_CODES.text);
            now += wait;
            assert_eq!(wrong(&c, now), crate::say::REMOTE_SIGN_IN_FAILED.text);
        }
        now += LONGEST_LOCK;
        spend(&c, &code(&secret, now / STEP), now).unwrap();
        assert_eq!(number(&c, WRONG).unwrap(), 0);
        assert_eq!(wrong(&c, now), crate::say::REMOTE_SIGN_IN_FAILED.text);
        write(&c, WRONG, "9000").unwrap();
        wrong(&c, now);
        assert_eq!(number(&c, LOCKED_UNTIL).unwrap(), now + LONGEST_LOCK);
    }
    #[test]
    fn backups_leave_the_key_out() {
        let (t, app) = catalog();
        enable_for_test(&mut app.db.lock().unwrap());
        start(&app.db.lock().unwrap()).unwrap();
        let keys = [SECRET, PENDING].map(|k| read(&app.db.lock().unwrap(), k).unwrap().unwrap());
        let saved = crate::backup::export(&app.db, t.path()).unwrap();
        let bytes = std::fs::read(saved.join("collection.sqlite")).unwrap();
        for key in keys {
            assert!(!bytes.windows(key.len()).any(|part| part == key.as_bytes()));
        }
    }
    #[cfg(unix)]
    #[test]
    fn the_terminal_picture_is_square_and_complete() {
        let picture = terminal_picture(&address(&crate::lan_tls::base32(&[9; 20]))).unwrap();
        let widths: std::collections::BTreeSet<_> = picture.lines().map(|l| l.chars().count()).collect();
        assert_eq!(widths.len(), 1);
        let width = *widths.first().unwrap();
        assert_eq!(picture.lines().count(), width.div_ceil(2));
        assert!(picture.lines().next().unwrap().chars().all(|c| c == '█'), "quiet edge");
    }
}
