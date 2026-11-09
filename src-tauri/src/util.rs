use std::time::{SystemTime, UNIX_EPOCH};

pub fn now() -> i64 {
    SystemTime::now().duration_since(UNIX_EPOCH).unwrap_or_default().as_secs() as i64
}

pub fn normalize_path(path: &str) -> String {
    path.trim().trim_end_matches(['\\', '/']).replace('/', "\\").to_lowercase()
}

pub const STATUSES: &[&str] = &["active", "paused", "completed", "archived"];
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
        && matches!(s[5..7].parse::<u32>(), Ok(1..=12)) && matches!(s[8..10].parse::<u32>(), Ok(1..=31));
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
    }

    #[test]
    fn urls() {
        assert!(valid_url("u", &Some("https://github.com/a/b".into())).is_ok());
        assert!(valid_url("u", &Some("git@github.com:a/b.git".into())).is_ok());
        assert!(valid_url("u", &Some("javascript:alert(1)".into())).is_err());
        assert!(valid_url("u", &Some("file:///c:/x".into())).is_err());
    }

    #[test]
    fn paths_normalize() {
        assert_eq!(normalize_path("D:/A/b/"), "d:\\a\\b");
    }
}
