use std::time::{SystemTime, UNIX_EPOCH};

pub fn now() -> i64 {
    SystemTime::now().duration_since(UNIX_EPOCH).unwrap_or_default().as_secs() as i64
}

/// Days since 1970-01-01 for a proleptic Gregorian date (Howard Hinnant's days_from_civil).
fn days_from_civil(y: i64, m: i64, d: i64) -> i64 {
    let y = if m <= 2 { y - 1 } else { y };
    let era = y.div_euclid(400);
    let yoe = y - era * 400;
    let doy = (153 * (m + if m > 2 { -3 } else { 9 }) + 2) / 5 + d - 1;
    era * 146097 + yoe * 365 + yoe / 4 - yoe / 100 + doy - 719468
}

fn days_in_month(y: i64, m: i64) -> i64 {
    match m { 2 if (y % 4 == 0 && y % 100 != 0) || y % 400 == 0 => 29, 2 => 28, 4 | 6 | 9 | 11 => 30, _ => 31 }
}

/// True only for a real calendar day (2026-02-30 is not one). New input is held to this; see `valid_date`.
pub fn is_real_date(s: &str) -> bool {
    let (Some(y), Some(m), Some(d)) = (s.get(0..4).and_then(|x| x.parse::<i64>().ok()), s.get(5..7).and_then(|x| x.parse::<i64>().ok()), s.get(8..10).and_then(|x| x.parse::<i64>().ok())) else { return false };
    s.len() == 10 && s.as_bytes()[4] == b'-' && s.as_bytes()[7] == b'-' && (1..=12).contains(&m) && (1..=days_in_month(y, m)).contains(&d)
}

/// YYYY-MM-DD → day number. Deliberately lenient (day 1-31): dates stored by older builds, such as 2026-02-30, must still
/// read (they roll into the next month) instead of silently dropping out of health, analytics and recommendations.
pub fn day_number(s: &str) -> Option<i64> {
    let (y, m, d) = (s.get(0..4)?.parse().ok()?, s.get(5..7)?.parse().ok()?, s.get(8..10)?.parse().ok()?);
    if s.as_bytes().get(4) != Some(&b'-') || !(1..=12).contains(&m) || !(1..=31).contains(&d) { return None; }
    Some(days_from_civil(y, m, d))
}

pub fn days_between(from: &str, to: &str) -> Option<i64> { Some(day_number(to)? - day_number(from)?) }

/// RFC3339 UTC timestamp ("2026-11-09T20:40:06.793Z") → unix seconds. Offsets other than Z are not needed here.
pub fn iso_to_unix(s: &str) -> Option<i64> {
    let days = day_number(s.get(0..10)?)?;
    let (h, mi, se): (i64, i64, i64) = (s.get(11..13)?.parse().ok()?, s.get(14..16)?.parse().ok()?, s.get(17..19)?.parse().ok()?);
    Some(days * 86400 + h * 3600 + mi * 60 + se)
}

/// Unix seconds → YYYY-MM-DD (UTC).
pub fn unix_to_day(t: i64) -> String {
    let z = t.div_euclid(86400) + 719468;
    let era = z.div_euclid(146097);
    let doe = z - era * 146097;
    let yoe = (doe - doe / 1460 + doe / 36524 - doe / 146096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    format!("{:04}-{:02}-{:02}", yoe + era * 400 + i64::from(m <= 2), m, d)
}

/// A process with no console window flashing up (Windows), stdin closed.
pub fn quiet_command(program: &str) -> std::process::Command {
    let mut c = std::process::Command::new(program);
    c.stdin(std::process::Stdio::null());
    #[cfg(windows)]
    { use std::os::windows::process::CommandExt; c.creation_flags(0x0800_0000); }
    c
}

/// Lower-cased, backslash-separated, no trailing separator, and `.` / `..` collapsed, so `D:\r\x\..\x` and `D:\r\x` are the
/// same folder when comparing. UNC paths are left as written.
pub fn normalize_path(path: &str) -> String {
    let p = path.trim().trim_end_matches(['\\', '/']).replace('/', "\\").to_lowercase();
    if p.starts_with("\\\\") { return p; }
    let mut parts: Vec<&str> = Vec::new();
    for seg in p.split('\\') {
        match seg {
            "." => {}
            ".." => match parts.last() { Some(l) if *l != ".." && !l.is_empty() && !l.ends_with(':') => { parts.pop(); } _ => parts.push("..") },
            s => parts.push(s),
        }
    }
    parts.join("\\")
}

pub const STATUSES: &[&str] = &["planning", "active", "paused", "completed", "archived"];
pub const PRIORITIES: &[&str] = &["low", "medium", "high", "critical"];
pub const PROJECT_TYPES: &[&str] = &["web", "desktop", "mobile", "api", "ai", "research", "automation", "business", "learning", "experiment", "other"];
pub const TASK_STATUSES: &[&str] = &["backlog", "ready", "in_progress", "blocked", "awaiting_approval", "completed", "cancelled"];

pub fn one_of(field: &str, value: &str, allowed: &[&str]) -> Result<(), String> {
    if allowed.contains(&value) { Ok(()) } else { Err(format!("Invalid {field}: {value}")) }
}

/// Accepts empty/None, otherwise a real calendar-shaped YYYY-MM-DD.
pub fn valid_date(field: &str, v: &Option<String>) -> Result<(), String> {
    let Some(s) = v.as_deref().filter(|s| !s.is_empty()) else { return Ok(()) };
    let b = s.as_bytes();
    let ok = b.len() == 10 && b[4] == b'-' && b[7] == b'-'
        && s.char_indices().all(|(i, c)| i == 4 || i == 7 || c.is_ascii_digit())
        && is_real_date(s);
    if ok { Ok(()) } else { Err(format!("{field} must be a date in YYYY-MM-DD format")) }
}

/// Only http(s) URLs (or a git remote such as git@host:org/repo) are stored; blocks javascript:/file: etc.
pub fn valid_url(field: &str, v: &Option<String>) -> Result<(), String> {
    let Some(s) = v.as_deref().map(str::trim).filter(|s| !s.is_empty()) else { return Ok(()) };
    let ok = s.starts_with("https://") || s.starts_with("http://") || (s.starts_with("git@") && s.contains(':'));
    if ok && !s.contains(char::is_whitespace) { Ok(()) } else { Err(format!("{field} must be an http(s) URL")) }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn dates() {
        assert!(valid_date("d", &Some("2026-11-10".into())).is_ok());
        assert!(valid_date("d", &None).is_ok());
        assert!(valid_date("d", &Some("".into())).is_ok());
        assert!(valid_date("d", &Some("2026-13-10".into())).is_err());
        assert!(valid_date("d", &Some("10/11/2026".into())).is_err());
        // calendar-impossible days are refused (they used to be accepted and silently roll into the next month)
        for bad in ["2026-02-31", "2026-04-31", "2026-02-29", "2026-06-00"] { assert!(valid_date("d", &Some(bad.into())).is_err(), "{bad}"); }
        assert!(valid_date("d", &Some("2028-02-29".into())).is_ok() && valid_date("d", &Some("2026-12-31".into())).is_ok());
        // ...but reads stay lenient so a date stored by an older build is not dropped from calculations
        assert!(day_number("2026-02-30").is_some() && !is_real_date("2026-02-30"));
        assert_eq!(days_between("2026-02-28", "2026-02-30"), Some(2));
    }

    #[test]
    fn urls() {
        assert!(valid_url("u", &Some("https://github.com/a/b".into())).is_ok());
        assert!(valid_url("u", &Some("git@github.com:a/b.git".into())).is_ok());
        assert!(valid_url("u", &Some("javascript:alert(1)".into())).is_err());
        assert!(valid_url("u", &Some("file:///c:/x".into())).is_err());
    }

    #[test]
    fn time_conversions() {
        assert_eq!(day_number("1970-01-01"), Some(0));
        assert_eq!(days_between("2024-02-28", "2024-03-01"), Some(2));
        assert_eq!(iso_to_unix("2026-11-09T20:40:06.793Z"), Some(1_794_256_806));
        assert_eq!(unix_to_day(1_794_256_806), "2026-11-09");
        assert_eq!(unix_to_day(0), "1970-01-01");
        assert_eq!(iso_to_unix("garbage"), None);
    }

    #[test]
    fn paths_normalize() {
        assert_eq!(normalize_path("D:/A/b/"), "d:\\a\\b");
        assert_eq!(normalize_path(r"D:\r\x\..\x"), r"d:\r\x");
        assert_eq!(normalize_path(r"D:\r\.\x\y\..\.."), r"d:\r");
        assert_eq!(normalize_path(r"\\Host\Share\a\..\b"), r"\\host\share\a\..\b"); // UNC untouched
    }
}
