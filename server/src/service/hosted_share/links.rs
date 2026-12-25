//! The delete capability stays in a private local directory, never in UI lists or backups.
use super::*;
use std::fs;

const DAY: u64 = 86_400_000;

// Worker returns Date.toISOString() UTC with milliseconds, not local time.
pub(super) fn utc_ms(s: &str) -> Option<u64> {
    if !s.is_ascii() || s.len() != 24 || &s[4..5] != "-" || &s[7..8] != "-" || &s[10..11] != "T"
        || &s[13..14] != ":" || &s[16..17] != ":" || &s[19..20] != "." || !s.ends_with('Z') { return None; }
    let num = |i: usize, j: usize| s.get(i..j)?.parse::<u64>().ok();
    let (year, month, date) = (num(0,4)?, num(5,7)?, num(8,10)?);
    let (hour, min, sec) = (num(11,13)?, num(14,16)?, num(17,19)?);
    if year < 1970 || !(1..=12).contains(&month) || hour > 23 || min > 59 || sec > 59 { return None; }
    let leap = |y: u64| y % 4 == 0 && (y % 100 != 0 || y % 400 == 0);
    let lengths = [31, if leap(year) {29} else {28}, 31,30,31,30,31,31,30,31,30,31];
    let index = month as usize - 1;
    if date == 0 || date > lengths[index] { return None; }
    let days = (1970..year).map(|y| if leap(y) {366} else {365}).sum::<u64>()
        + lengths[..index].iter().sum::<u64>() + date - 1;
    Some(days * DAY + (hour * 3600 + min * 60 + sec) * 1000 + num(20,23)?)
}

#[derive(Serialize, Deserialize)]
pub(super) struct Link {
    pub id: String,
    pub key: String,
    pub token: String,
    pub ttl: String,
    pub created_at: u64,
    pub expires_at: Option<u64>,
}

impl Link {
    pub fn expired(&self, now: u64) -> bool { self.expires_at.is_some_and(|end| end <= now) }
    pub fn public(&self, now: u64) -> Value {
        json!({"id":self.id,"ttl":self.ttl,"createdAt":self.created_at,"expiresAt":self.expires_at,"expired":self.expired(now)})
    }
}

fn storage(root: &Path) -> Result<(fs::File, PathBuf, Vec<Link>)> {
    fs::create_dir_all(root.parent().ok_or_else(|| anyhow!("Missing storage root"))?)?;
    #[cfg(windows)]
    super::private_dir::private_dir(root)?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::{DirBuilderExt, MetadataExt};
        if let Err(e) = fs::DirBuilder::new().mode(0o700).create(root)
            && e.kind() != std::io::ErrorKind::AlreadyExists { return Err(e.into()); }
        let meta = fs::symlink_metadata(root)?;
        // SAFETY: geteuid has no arguments and cannot fail.
        let owner = unsafe { libc::geteuid() };
        ensure!(meta.is_dir() && meta.mode() & 0o077 == 0 && meta.uid() == owner, "Unsafe share directory");
    }
    let lock = fs::OpenOptions::new().create(true).truncate(false).write(true).open(root.join("links.lock"))?;
    fs2::FileExt::try_lock_exclusive(&lock).map_err(|_| anyhow!("Share storage busy"))?;
    let path = root.join("links.json");
    let links: Vec<Link> = match fs::read(&path) {
        Ok(data) => serde_json::from_slice(&data).map_err(|_| anyhow!("Cannot read saved links"))?,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Vec::new(),
        Err(e) => return Err(e.into()),
    };
    for row in &links {
        ensure!(valid_id(&row.id) && !row.token.is_empty() && row.key.len() == 43 && B64.decode(&row.key).is_ok()
            && matches!((row.ttl.as_str(), row.expires_at), ("forever", None) | ("7d" | "30d", Some(_))), "Invalid saved link");
    }
    Ok((lock, path, links))
}

fn save(path: &Path, rows: &[Link]) -> Result<()> {
    crate::store::write_atomic(path, &serde_json::to_vec(rows)?, true)
}

pub(super) fn preflight(root: &Path) -> Result<()> {
    let (_guard, path, rows) = storage(root)?;
    save(&path, &rows)
}

pub(super) fn insert(root: &Path, link: &Link) -> Result<()> {
    ensure!(matches!((link.ttl.as_str(), link.expires_at), ("forever", None) | ("7d" | "30d", Some(_))), "Invalid expiry");
    let (_guard, path, mut rows) = storage(root)?;
    ensure!(!rows.iter().any(|row| row.id == link.id), "Duplicate link");
    rows.insert(0, Link { id: link.id.clone(), key: link.key.clone(), token: link.token.clone(),
        ttl: link.ttl.clone(), created_at: link.created_at, expires_at: link.expires_at });
    save(&path, &rows)
}

pub(super) fn list(root: &Path, now: u64, clear: bool) -> Result<Value> {
    let (_guard, path, mut rows) = storage(root)?;
    let before = rows.len();
    let cutoff = if clear { now } else { now.saturating_sub(30 * DAY) };
    rows.retain(|row| !row.expired(cutoff));
    if rows.len() != before { save(&path, &rows)?; }
    Ok(Value::Array(rows.iter().map(|row| row.public(now)).collect()))
}

pub(super) fn find(root: &Path, id: &str) -> Result<Link> {
    ensure!(valid_id(id), "Invalid share id");
    storage(root)?.2.into_iter().find(|row| row.id == id).ok_or_else(|| anyhow!("Unknown local link"))
}

pub(super) fn remove(root: &Path, link: &Link) -> Result<()> {
    let (_guard, path, mut rows) = storage(root)?;
    rows.retain(|row| row.id != link.id || row.token != link.token);
    save(&path, &rows)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn private_local_records_and_expiry() -> Result<()> {
        assert_eq!(utc_ms("1970-01-02T00:00:01.002Z"), Some(DAY + 1002));
        assert_eq!(utc_ms("2023-02-29T00:00:00.000Z"), None);
        let tmp = tempfile::tempdir()?;
        let root = tmp.path().join("hosted");
        let mut link = Link { id:"a012345678".into(), token:"private-token".into(), key:B64.encode([2;32]),
            ttl:"7d".into(), created_at:DAY, expires_at:Some(8 * DAY) };
        insert(&root, &link)?;
        let rows = list(&root, 8 * DAY, false)?;
        assert_eq!(rows[0]["expired"], true);
        assert!(!rows.to_string().contains("private-token") && !rows.to_string().contains(&link.key));
        link.id = "b012345678".into();
        link.ttl = "forever".into();
        link.expires_at = None;
        insert(&root, &link)?;
        assert_eq!(list(&root, 9 * DAY, true)?, json!([link.public(9 * DAY)]));
        remove(&root, &link)?;
        assert!(find(&root, &link.id).is_err());
        Ok(())
    }
}
