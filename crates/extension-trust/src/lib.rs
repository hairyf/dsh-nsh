//! Native only. The engine supplies its private updates directory, never JS or RPC.
use nsh_package::{PublicKey, TrustStore};
use serde::{Deserialize, Serialize};
use std::{
    collections::BTreeMap,
    fs,
    io::{ErrorKind, Write},
    path::{Path, PathBuf},
    sync::OnceLock,
};

pub const HOST: &str = "dev.dshnsh.app";
static UPDATES: OnceLock<PathBuf> = OnceLock::new();

pub fn init(host: &str, dir: &Path) {
    if host == HOST {
        UPDATES.get_or_init(|| dir.to_owned());
    }
}
pub fn directory() -> Result<&'static Path, String> {
    UPDATES
        .get()
        .map(PathBuf::as_path)
        .ok_or_else(|| "NSH extension host unavailable".into())
}
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq)]
pub struct Grant {
    pub package: String,
    pub root: String,
    pub certified: bool,
    pub revoked: bool,
}
pub type Grants = BTreeMap<String, Grant>;
const FILE: &str = "publisher-grants.json";

pub fn read(dir: &Path) -> Result<Grants, String> {
    let bytes = match fs::read(dir.join(FILE)) {
        Ok(bytes) => bytes,
        Err(e) if e.kind() == ErrorKind::NotFound => return Ok(Grants::new()),
        Err(e) => return Err(e.to_string()),
    };
    serde_json::from_slice(&bytes).map_err(|e| e.to_string())
}

pub fn check(grants: &Grants, id: &str, next: &Grant) -> Result<(), String> {
    for (other, binding) in grants.iter().filter(|(_, g)| !g.revoked) {
        if (other.eq_ignore_ascii_case(id) || binding.package == next.package)
            && (other != id || binding != next)
        {
            return Err(format!("Publisher conflict: revoke {other} first"));
        }
    }
    Ok(())
}

pub fn change(dir: &Path, id: &str, next: Option<Grant>) -> Result<(), String> {
    fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    let lock = fs::File::options()
        .create(true)
        .truncate(false)
        .read(true)
        .write(true)
        .open(dir.join("publisher.lock"))
        .map_err(|e| e.to_string())?;
    fs2::FileExt::lock_exclusive(&lock).map_err(|e| e.to_string())?;
    let mut grants = read(dir)?;
    if let Some(binding) = next {
        check(&grants, id, &binding)?;
        grants.insert(id.into(), binding);
    } else if let Some(grant) = grants.get_mut(id) {
        grant.revoked = true;
    }
    let mut tmp = tempfile::NamedTempFile::new_in(dir).map_err(|e| e.to_string())?;
    tmp.write_all(&serde_json::to_vec(&grants).map_err(|e| e.to_string())?)
        .map_err(|e| e.to_string())?;
    tmp.as_file().sync_all().map_err(|e| e.to_string())?;
    tmp.persist(dir.join(FILE)).map_err(|e| e.to_string())?;
    Ok(())
}

pub fn reserved(id: &str) -> bool {
    id.to_ascii_lowercase().starts_with("dev.dshnsh.")
}

fn registered_key(id: &str, package: &str) -> Result<PublicKey, String> {
    let registry: serde_json::Value =
        serde_json::from_str(include_str!("../../../plugins/developers/verified.json"))
            .map_err(|e| e.to_string())?;
    let record = &registry[id];
    if record["package"] != package {
        return Err("Developer registration mismatch".into());
    }
    PublicKey::from_base64(
        record["releaseKey"]
            .as_str()
            .ok_or("Unknown certified extension")?,
    )
    .map_err(|e| e.to_string())
}

pub fn visible_grants(dir: &Path) -> Result<Grants, String> {
    let mut grants = read(dir)?;
    for (id, grant) in &mut grants {
        if grant.certified {
            grant.certified = registered_key(id, &grant.package)
                .and_then(|key| check_release(id, &key.id(), None))
                .is_ok();
        }
    }
    Ok(grants)
}

pub fn check_release(
    id: &str,
    key_id: &str,
    certified_package: Option<&str>,
) -> Result<(), String> {
    let revoked: Vec<String> =
        serde_json::from_str(include_str!("../../../plugins/developers/revoked.json"))
            .map_err(|e| e.to_string())?;
    for key in revoked {
        let key = PublicKey::from_base64(&key).map_err(|e| e.to_string())?;
        if key.id() == key_id {
            return Err("Revoked extension release key".into());
        }
    }
    if let Some(package) = certified_package {
        if registered_key(id, package)?.id() != key_id {
            return Err("Developer registration mismatch".into());
        }
    }
    Ok(())
}

pub fn check_installed(
    dir: &Path,
    id: &str,
    key_id: &str,
    roots: &[PublicKey],
) -> Result<(), String> {
    if reserved(id) {
        return Ok(());
    }
    let grant = read(dir)?.remove(id).ok_or("Missing project grant")?;
    if grant.revoked || !grant.certified || !roots.iter().any(|key| key.to_base64() == grant.root) {
        return Err("Project root or publisher grant changed".into());
    }
    check_release(id, key_id, Some(&grant.package))
}

pub fn publisher(
    dir: &Path,
    host: &str,
    id: &str,
    certified: bool,
) -> Result<Option<PublicKey>, String> {
    if host != HOST || reserved(id) {
        return Ok(None);
    }
    let Some(grant) = read(dir)?.remove(id) else {
        return Err(format!("No local publisher grant for {id}"));
    };
    if grant.revoked || grant.certified != certified {
        return Err(format!("Publisher not authorized for {id}"));
    }
    PublicKey::from_base64(&grant.root)
        .map(Some)
        .map_err(|e| e.to_string())
}

pub fn trust(dir: &Path, roots: &[PublicKey]) -> Result<TrustStore, String> {
    let mut store = TrustStore::open(dir.join("trust")).map_err(|e| e.to_string())?;
    for root in roots {
        store.add_root(*root);
    }
    Ok(store)
}

#[cfg(test)]
mod tests {
    use super::*;
    use nsh_package::SecretKey;

    #[test]
    fn device_grants_reject_conflicts_and_require_explicit_rotation() {
        let dir = tempfile::tempdir().unwrap();
        let other = tempfile::tempdir().unwrap();
        let id = "org.example.plugin";
        let first = Grant {
            package: "example".into(),
            root: SecretKey::generate().unwrap().public().to_base64(),
            certified: false,
            revoked: false,
        };
        let second = Grant {
            root: SecretKey::generate().unwrap().public().to_base64(),
            ..first.clone()
        };
        change(dir.path(), id, Some(first.clone())).unwrap();
        assert!(change(dir.path(), id, Some(second.clone())).is_err());
        assert!(change(dir.path(), "org.example.other", Some(first.clone())).is_err());
        assert!(publisher(other.path(), HOST, id, false).is_err());
        assert!(publisher(dir.path(), HOST, id, true).is_err());
        assert!(
            publisher(dir.path(), "other.host", id, false)
                .unwrap()
                .is_none()
        );
        assert!(
            publisher(dir.path(), HOST, "dev.dshnsh.app", false)
                .unwrap()
                .is_none()
        );
        assert_eq!(
            publisher(dir.path(), HOST, id, false)
                .unwrap()
                .unwrap()
                .to_base64(),
            first.root
        );
        change(dir.path(), id, None).unwrap();
        assert!(publisher(dir.path(), HOST, id, false).is_err());
        change(dir.path(), id, Some(second.clone())).unwrap();
        assert_eq!(read(dir.path()).unwrap()[id], second);
    }
}
