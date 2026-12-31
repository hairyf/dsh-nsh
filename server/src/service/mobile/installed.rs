use super::*;
use crate::{install, runtime::managed};
use std::fs::{self, File};

fn engines(home: &Path) -> Vec<PathBuf> {
    let root = home.join("dsh-runtimes");
    if !managed::plain_dir(&root) {
        return vec![];
    }
    let updates = install::updates_dir(home);
    let mut dirs = Vec::new();
    for base in [&root, &updates] {
        if !managed::plain_dir(base) {
            continue;
        }
        for entry in fs::read_dir(base).into_iter().flatten().flatten() {
            let path = entry.path();
            let versioned = entry
                .file_name()
                .to_string_lossy()
                .starts_with("nsh-runtime-");
            if versioned == (base == &root) && managed::installed_version(&path).is_some() {
                dirs.push(path);
            }
        }
    }
    dirs
}

fn ubuntu_ready(root: &Path, arch: &str) -> bool {
    let Some(spec) = install::android_glibc_spec(arch) else {
        return false;
    };
    managed::plain_dir(root)
        && fs::read_to_string(root.join(".sha256")).is_ok_and(|s| s == spec.sha256)
        && [
            spec.loader_rel_path,
            "usr/bin/env",
            "usr/bin/bash",
            "usr/bin/dash",
        ]
        .iter()
        .all(|p| root.join(p).is_file())
}

fn payloads(home: &Path) -> Vec<PathBuf> {
    #[cfg(target_os = "ios")]
    if home.ends_with("rootfs/root/.dsh") {
        let tree = crate::runtime::ios_runtime_dir(home);
        if managed::plain_dir(tree.parent().unwrap()) && crate::runtime::ios_installed(&tree) {
            return vec![tree];
        }
    }
    if !cfg!(target_os = "android") {
        return vec![];
    }
    let mut dirs = engines(home);
    let ubuntu = install::android_glibc_dir(home);
    if dirs.is_empty() || !ubuntu_ready(&ubuntu, std::env::consts::ARCH) {
        return vec![];
    }
    dirs.push(ubuntu);
    dirs
}

fn retire(home: &Path, dirs: &[PathBuf]) -> Result<()> {
    let mut leases = Vec::new();
    for path in dirs {
        ensure!(
            managed::plain_dir(path) && managed::plain_dir(path.parent().unwrap()),
            "Invalid runtime directory"
        );
        let lease = managed::lock_file(home, path)?;
        fs2::FileExt::try_lock_exclusive(&lease)?;
        leases.push(lease);
    }
    // Rename all published layers first. A failed rename can still be rolled back.
    let mut retired = Vec::new();
    for dir in dirs {
        let target = dir.with_file_name(format!(".nsh-retired-{}", uuid::Uuid::new_v4()));
        if let Err(error) = fs::rename(dir, &target) {
            for (path, original) in retired.iter().rev() {
                let _ = fs::rename(path, original);
            }
            return Err(error.into());
        }
        retired.push((target, dir));
    }
    for (path, _) in retired {
        fs::remove_dir_all(path)?;
    }
    Ok(())
}

impl DshNshService {
    pub fn local_installed(&self) -> bool {
        !payloads(&self.dsh_home).is_empty()
    }

    pub async fn uninstall_mobile_runtime(&self) -> Result<Value> {
        let _guard = self
            .lifecycle
            .try_lock()
            .map_err(|_| anyhow!("runtime/busy"))?;
        let home = &self.dsh_home;
        let dirs = payloads(home);
        let Some(first) = dirs.first() else {
            bail!("runtime/not-installed")
        };
        let lock_path = if cfg!(target_os = "ios") {
            first.with_file_name("install.lock")
        } else {
            home.join("dsh-runtimes/android-install.lock")
        };
        let lock = File::options()
            .create(true)
            .truncate(false)
            .write(true)
            .open(lock_path)?;
        fs2::FileExt::try_lock_exclusive(&lock)?;
        let remote = self.active_gateway.lock().unwrap().is_some();
        if !remote {
            self.stop_locked().await?;
        }
        #[cfg(target_os = "ios")]
        crate::runtime::wait_ios_stopped().await?;
        retire(home, &dirs)?;
        self.runtime.clear_installation();
        Ok(json!({"status":self.runtime_status()}))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn incomplete_or_replaced_android_layers_are_not_installed() {
        let tmp = tempfile::tempdir().unwrap();
        let root = tmp.path();
        let spec = install::android_glibc_spec("aarch64").unwrap();
        for file in [
            spec.loader_rel_path,
            "usr/bin/env",
            "usr/bin/bash",
            "usr/bin/dash",
        ] {
            let path = root.join(file);
            fs::create_dir_all(path.parent().unwrap()).unwrap();
            fs::write(path, b"payload").unwrap();
        }
        assert!(!ubuntu_ready(root, "aarch64"));
        fs::write(root.join(".sha256"), spec.sha256).unwrap();
        assert!(ubuntu_ready(root, "aarch64"));
        assert!(!ubuntu_ready(root, "x86_64"));
        fs::remove_file(root.join("usr/bin/env")).unwrap();
        assert!(!ubuntu_ready(root, "aarch64"));
    }

    #[test]
    fn remove_only_verified_managed_engines_and_reject_live_leases() {
        let tmp = tempfile::tempdir().unwrap();
        let home = tmp.path();
        let installed = install::managed_runtime_dir(home);
        let npm = installed.join("npm");
        let entry = npm.join(managed::ENTRY);
        fs::create_dir_all(entry.parent().unwrap()).unwrap();
        fs::write(&entry, "payload").unwrap();
        assert!(engines(home).is_empty());
        let package = npm.join("node_modules/@deepseek-ai/dsh/package.json");
        fs::write(
            package,
            json!({"name":"@deepseek-ai/dsh", "version":install::DSH_VERSION}).to_string(),
        )
        .unwrap();
        let unrelated = [
            "profiles/test",
            "dsh-nsh/sessions",
            "workspace",
            "dsh-runtimes/nsh-runtime-1.2.3",
            "dsh-runtimes/node",
        ];
        for dir in unrelated {
            fs::create_dir_all(home.join(dir)).unwrap();
        }
        assert_eq!(engines(home), vec![installed.clone()]);
        let lease = managed::lease(home, &installed).unwrap();
        assert!(retire(home, &engines(home)).is_err());
        drop(lease);
        retire(home, &engines(home)).unwrap();
        assert!(!installed.exists());
        for dir in unrelated {
            assert!(home.join(dir).exists());
        }
    }
}
