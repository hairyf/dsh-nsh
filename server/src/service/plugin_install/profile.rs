//! A failed pnpm operation can restore package.json and the lockfile but leave
//! an incomplete node_modules. Never run it against the active module tree.
use super::*;
use crate::plugin_guard::ProfileLock;
use crate::service::extensions;
use anyhow::Context;
use std::collections::BTreeMap;
use std::fs;
use tempfile::TempDir;

const LOCKFILE: &str = "pnpm-lock.yaml";
const WORKSPACE: &str = "pnpm-workspace.yaml";
const LINKER: &str = "--config.node-linker=hoisted";
const PEERS: &str = "--config.auto-install-peers=false";

type Versions = BTreeMap<String, String>;

fn manifest(dir: &Path) -> Result<Value> {
    read_manifest(dir).context("plugins/invalid-profile")
}

fn dependency_versions(dir: &Path, package: &Value) -> Result<Versions> {
    let mut versions = Versions::new();
    if let Some(deps) = package["dependencies"].as_object() {
        for (name, spec) in deps {
            ensure!(
                is_bare_package_spec(name) && !name.split('/').any(|s| s.starts_with('.')),
                "plugins/invalid-package"
            );
            let spec = spec.as_str().context("plugins/invalid-spec")?;
            // Local links can intentionally point outside node_modules.
            if is_local_spec(spec) || spec.starts_with("npm:") {
                continue;
            }
            let installed = read_manifest(&dir.join("node_modules").join(name))
                .filter(|p| p["name"] == *name)
                .and_then(|p| p["version"].as_str().map(str::to_owned))
                .with_context(|| format!("plugins/missing-package: {name}"))?;
            ensure!(
                Version::parse(spec).is_err() || installed == spec,
                "plugins/unexpected-package: {name}@{installed} (expected {spec})"
            );
            versions.insert(name.clone(), installed);
        }
    }
    Ok(versions)
}

pub(in crate::service) fn fill_missing_versions(dir: &Path, rows: &mut [Value]) {
    let Some(package) = read_manifest(dir) else {
        return;
    };
    for row in rows {
        if row["installed"] == true
            && row["availability"] == "missing"
            && row["version"].is_null()
            && let Some(name) = row["name"].as_str()
            && let Some(spec) = package["dependencies"][name].as_str()
            && Version::parse(spec).is_ok()
        {
            // Host omits update eligibility when resolution failed. Only
            // restore it for an unambiguous direct, pinned registry source.
            if row["official"] == false
                && row["readOnlyReason"].is_null()
                && row["source"] == format!("{name}@{spec}")
                && registry_name(name)
            {
                row["update"] = "registry".into();
            }
            row["version"] = spec.into();
        }
    }
}

fn check_run(dir: &Path) -> Result<()> {
    let record = dir.join(".plugin-manager/run.json");
    if record.try_exists()? {
        let run: Value = serde_json::from_slice(&fs::read(record)?)?;
        let pid = run["pid"]
            .as_u64()
            .and_then(|v| u32::try_from(v).ok())
            .filter(|p| *p != 0)
            .context("plugins/invalid-pnpm-record")?;
        ensure!(!crate::runtime::is_pid_alive(pid), "plugins/profile-busy");
    }
    Ok(())
}

// Keep the same parent for relative links. Hoisted packages remain usable
// after rename, unlike Windows junctions into an absolute virtual store.
struct Stage {
    dir: TempDir,
    original: Value,
    versions: Versions,
    pnpm: Option<Version>,
}

impl Stage {
    async fn prepare(home: &Path, profile: &Path) -> Result<Self> {
        check_run(profile)?;
        let dir = tempfile::Builder::new()
            .prefix("n")
            .tempdir_in(home.join("profiles"))?;
        for name in [
            "package.json",
            LOCKFILE,
            WORKSPACE,
            ".npmrc",
            "compatibility.json",
        ] {
            let src = profile.join(name);
            if src.try_exists()? {
                ensure!(
                    src.symlink_metadata()?.is_file(),
                    "plugins/unsafe-profile-file: {name}"
                );
                fs::copy(src, dir.path().join(name))?;
            }
        }
        let original = manifest(dir.path())?;
        let pnpm = crate::tools::ensure(home).await?;
        if let Some(deps) = original["dependencies"]
            .as_object()
            .filter(|d| !d.is_empty())
        {
            // CLI compatibility checks also reject disabled plugins if the
            // original versions are missing when add/remove begins.
            let mut args = vec![
                "install".into(),
                PEERS.into(),
                LINKER.into(),
                "--prefer-offline".into(),
            ];
            for name in deps.keys() {
                extensions::configure_install(&mut args, name, dir.path(), pnpm.as_ref());
            }
            let frozen = dir.path().join(LOCKFILE).is_file();
            let mut result = hydrate(home, dir.path(), &args, frozen).await;
            if frozen
                && let Err(error) = &result
                && ["LOCKFILE", "ERR_PNPM_PACKAGE_MANAGER_NO_IMPORTER"]
                    .iter()
                    .any(|code| error.to_string().contains(code))
            {
                // A previous command can leave an outdated lockfile. Retry
                // resolution only in staging, preserving the active versions.
                fs::rename(
                    dir.path().join(LOCKFILE),
                    dir.path().join("rejected-lockfile.yaml"),
                )?;
                result = hydrate(home, dir.path(), &args, false).await;
            }
            result?;
        }
        let versions = dependency_versions(dir.path(), &original)?;
        for (name, version) in &versions {
            let spec = original["dependencies"][name].as_str().unwrap_or_default();
            if Version::parse(spec).is_err()
                && let Some(current) = read_manifest(&profile.join("node_modules").join(name))
            {
                ensure!(
                    current["version"] == *version,
                    "plugins/unexpected-dependency-change: {name}"
                );
            }
        }
        Ok(Self {
            dir,
            original,
            versions,
            pnpm,
        })
    }

    fn name(&self) -> &str {
        self.dir.path().file_name().unwrap().to_str().unwrap()
    }

    fn verify(&self, target: Option<&str>) -> Result<()> {
        let after = manifest(self.dir.path())?;
        let versions = dependency_versions(self.dir.path(), &after)?;
        for (name, version) in &self.versions {
            if Some(name.as_str()) != target {
                ensure!(
                    versions.get(name) == Some(version)
                        && after["dependencies"][name] == self.original["dependencies"][name],
                    "plugins/unexpected-dependency-change: {name}"
                );
            }
        }
        if let Some(before) = self.original["dsh"]["profile"]["bundles"].as_array() {
            let selection = &after["dsh"]["profile"]["bundles"];
            for name in before {
                if name.as_str() != target {
                    ensure!(
                        selection.as_array().is_some_and(|v| v.contains(name)),
                        "plugins/unexpected-selection-change: {name}"
                    );
                }
            }
        }
        Ok(())
    }

    fn publish(self, profile: &Path) -> Result<Publication> {
        ensure!(
            self.original == manifest(profile)?,
            "plugins/changed-during-install"
        );
        let mut published = Publication {
            profile: profile.to_owned(),
            stage: self.dir,
            moved: Vec::new(),
        };
        let staging = published.stage.path().to_owned();
        let previous = staging.join("previous");
        fs::create_dir(&previous)?;
        // Windows pnpm saves the absolute path in .modules.yaml even with
        // the hoisted linker. Keep subsequent Host operations on the live tree.
        #[cfg(windows)]
        relocate_store(&staging, profile)?;
        for name in ["node_modules", LOCKFILE, WORKSPACE, "package.json"] {
            let from = staging.join(name);
            let live = profile.join(name);
            if !from.try_exists()? {
                continue;
            }
            let existed = live.try_exists()?;
            if existed && name != "node_modules" {
                if fs::read(&from)? == fs::read(&live)? {
                    continue;
                }
                // An atomic file replacement keeps the manifest readable by
                // the Host throughout the switch, including inventory polls.
                fs::copy(&live, previous.join(name))?;
                fs::rename(&from, &live).with_context(|| format!("plugins/publish: {name}"))?;
                published.moved.push((name.into(), true));
                continue;
            }
            if existed && let Err(error) = fs::rename(&live, previous.join(name)) {
                #[cfg(windows)]
                if is_busy(&error) {
                    published.publish_children(Path::new(name))?;
                    continue;
                }
                return Err(error).with_context(|| format!("plugins/backup: {name}"));
            }
            published.moved.push((name.into(), existed));
            fs::rename(&from, &live).with_context(|| format!("plugins/publish: {name}"))?;
        }
        dependency_versions(profile, &manifest(profile)?)?;
        Ok(published)
    }
}

#[cfg(windows)]
fn is_busy(error: &std::io::Error) -> bool {
    matches!(error.raw_os_error(), Some(5 | 32 | 33))
}

#[cfg(windows)]
fn relocate_store(stage: &Path, profile: &Path) -> Result<()> {
    let modules = stage.join("node_modules");
    if !modules.try_exists()? {
        return Ok(());
    }
    ensure!(
        crate::runtime::managed::plain_dir(&modules),
        "plugins/unsafe-module-metadata"
    );
    let file = stage.join("node_modules/.modules.yaml");
    if !file.try_exists()? {
        return Ok(());
    }
    ensure!(
        file.symlink_metadata()?.is_file(),
        "plugins/unsafe-module-metadata"
    );
    let text = fs::read_to_string(&file)?;
    let mut data: Value = serde_json::from_str(&text).or_else(|_| serde_saphyr::from_str(&text))?;
    if let Some(path) = data["virtualStoreDir"].as_str()
        && let Ok(relative) = Path::new(path).strip_prefix(stage)
    {
        data["virtualStoreDir"] = json!(profile.join(relative));
        crate::store::write_atomic(&file, &serde_json::to_vec_pretty(&data)?, false)?;
    }
    Ok(())
}

async fn hydrate(home: &Path, dir: &Path, args: &[String], frozen: bool) -> Result<()> {
    let mut cmd = Command::from(crate::tools::pnpm_command(home)?);
    cmd.args(args)
        .arg(if frozen {
            "--frozen-lockfile"
        } else {
            "--no-frozen-lockfile"
        })
        .current_dir(dir)
        .env("DSH_HOME", home)
        .env_remove("DSH_PROFILE_DIR")
        .env_remove("DSH_PROFILE")
        .kill_on_drop(true);
    let output = timeout(Duration::from_secs(600), cmd.output()).await??;
    if !output.status.success() {
        let logs = format!(
            "{}\n{}",
            String::from_utf8_lossy(&output.stderr),
            String::from_utf8_lossy(&output.stdout)
        );
        anyhow::bail!("{}", pick_error_message(&logs));
    }
    Ok(())
}

// Also rolls back when a Host readback future is cancelled or times out.
struct Publication {
    profile: PathBuf,
    stage: TempDir,
    moved: Vec<(PathBuf, bool)>,
}

impl Publication {
    // A loaded native library prevents renaming every parent on Windows. Split
    // only the busy directories, keeping all other moves in the same journal.
    #[cfg(windows)]
    fn publish_children(&mut self, parent: &Path) -> Result<()> {
        use crate::runtime::managed::plain_dir;
        use std::collections::BTreeSet;
        let live = self.profile.join(parent);
        let from = self.stage.path().join(parent);
        ensure!(
            plain_dir(&live) && plain_dir(&from),
            "plugins/unsafe-module: {}",
            parent.display()
        );
        let previous = self.stage.path().join("previous").join(parent);
        fs::create_dir(&previous)?;
        let entries = |dir: &Path| -> std::io::Result<BTreeSet<_>> {
            fs::read_dir(dir)?
                .map(|entry| entry.map(|item| item.file_name()))
                .collect()
        };
        let old = entries(&live)?;
        let new = entries(&from)?;
        for name in old.union(&new) {
            let path = parent.join(name);
            let source = from.join(name);
            let target = live.join(name);
            let existed = old.contains(name);
            let incoming = new.contains(name);
            if existed && let Err(error) = fs::rename(&target, previous.join(name)) {
                if !is_busy(&error) {
                    return Err(error)
                        .with_context(|| format!("plugins/backup: {}", path.display()));
                }
                if incoming && plain_dir(&target) && plain_dir(&source) {
                    self.publish_children(&path)?;
                    continue;
                }
                if incoming && same_module_file(&target, &source).unwrap_or(false) {
                    continue;
                }
                anyhow::bail!(
                    "plugins/module-busy: {} — Close DSH instances and other programs using this file, then retry ({error})",
                    path.display()
                );
            }
            self.moved.push((path.clone(), existed));
            if incoming {
                fs::rename(&source, &target)
                    .with_context(|| format!("plugins/publish: {}", path.display()))?;
            }
        }
        Ok(())
    }

    fn commit(mut self) {
        self.moved.clear();
    }
}

#[cfg(windows)]
fn same_module_file(a: &Path, b: &Path) -> std::io::Result<bool> {
    use std::io::Read;
    use std::os::windows::fs::{MetadataExt, OpenOptionsExt};
    use windows_sys::Win32::Storage::FileSystem::{
        FILE_ATTRIBUTE_REPARSE_POINT, FILE_FLAG_OPEN_REPARSE_POINT,
    };
    let open = |path: &Path| {
        fs::OpenOptions::new()
            .read(true)
            .custom_flags(FILE_FLAG_OPEN_REPARSE_POINT)
            .open(path)
    };
    let mut a = open(a)?;
    let mut b = open(b)?;
    let mut len = a.metadata()?.len();
    for meta in [a.metadata()?, b.metadata()?] {
        if !meta.is_file()
            || meta.file_attributes() & FILE_ATTRIBUTE_REPARSE_POINT != 0
            || meta.len() != len
        {
            return Ok(false);
        }
    }
    let mut left = [0; 16384];
    let mut right = [0; 16384];
    while len > 0 {
        let size = len.min(left.len() as u64) as usize;
        a.read_exact(&mut left[..size])?;
        b.read_exact(&mut right[..size])?;
        if left[..size] != right[..size] {
            return Ok(false);
        }
        len -= size as u64;
    }
    Ok(true)
}

impl Drop for Publication {
    fn drop(&mut self) {
        for (name, existed) in self.moved.drain(..).rev() {
            let live = self.profile.join(&name);
            if (live.symlink_metadata().is_ok()
                && fs::rename(&live, self.stage.path().join(&name)).is_err())
                || (existed
                    && fs::rename(self.stage.path().join("previous").join(name), live).is_err())
            {
                self.stage.disable_cleanup(true);
                eprintln!(
                    "[dsh-nsh] plugin rollback incomplete, preserved backup: {}",
                    self.stage.path().display()
                );
            }
        }
    }
}

pub(crate) async fn repair_profile(home: &Path, profile: &Path) -> Result<()> {
    let Some(package) = read_manifest(profile) else {
        return Ok(());
    };
    if dependency_versions(profile, &package).is_ok() {
        return Ok(());
    }
    let _lock = ProfileLock::acquire(profile).await?;
    if dependency_versions(profile, &manifest(profile)?).is_err() {
        let stage = Stage::prepare(home, profile).await?;
        stage.verify(None)?;
        stage.publish(profile)?.commit();
    }
    Ok(())
}

impl DshNshService {
    async fn confirm_profile(&self, conn: &DshConnection, profile: &str) -> Result<()> {
        let active = self.host_connection().await?;
        ensure!(
            active.base_url == conn.base_url
                && active.launch_token == conn.launch_token
                && self.active_gateway.lock().unwrap().is_none()
                && self.runtime.status().profile == profile,
            "plugins/stale-update"
        );
        Ok(())
    }

    async fn run_cli(&self, binary: &Path, mut args: Vec<String>) -> Result<()> {
        let _lease = crate::runtime::managed::binary_lease(&self.dsh_home, binary)?;
        args.push(LINKER.into());
        self.update_install_line(format!("dsh {}", args.join(" ")));
        let mut launch = crate::install::build_dsh_command(binary, &self.dsh_home);
        crate::tools::configure(&self.dsh_home, &mut launch)?;
        let mut cmd = Command::from(launch);
        cmd.args(args)
            .env("DSH_HOME", &self.dsh_home)
            .env_remove("DSH_PROFILE_DIR")
            .env_remove("DSH_PROFILE")
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .kill_on_drop(true);
        #[cfg(windows)]
        cmd.creation_flags(0x0800_0000);
        let mut child = cmd.spawn().context("无法启动 dsh plugin")?;
        let mut stdout = BufReader::new(child.stdout.take().unwrap()).lines();
        let mut stderr = BufReader::new(child.stderr.take().unwrap()).lines();
        let mut out_lines = Vec::new();
        let (mut out_open, mut err_open) = (true, true);
        while out_open || err_open {
            let line = tokio::select! {
                line = stdout.next_line(), if out_open => {
                    out_open = matches!(line, Ok(Some(_)));
                    line
                }
                line = stderr.next_line(), if err_open => {
                    err_open = matches!(line, Ok(Some(_)));
                    line
                }
            };
            if let Ok(Some(raw)) = line {
                let clean = strip_ansi(&raw).trim().to_owned();
                if !clean.is_empty() {
                    self.update_install_line(clean.clone());
                    out_lines.push(clean);
                }
            }
        }

        ensure!(
            child.wait().await?.success(),
            "{}",
            pick_error_message(&out_lines.join("\n"))
        );
        Ok(())
    }

    pub(super) async fn stage_install(
        &self,
        conn: &DshConnection,
        profile: &str,
        binary: &Path,
        spec: &str,
        registry: Option<&str>,
        params: &Value,
        updating: Option<&Value>,
    ) -> Result<Value> {
        let dir = self.dsh_home.join("profiles").join(profile);
        let lock = ProfileLock::acquire(&dir).await?;
        if let Some(bundle) = updating {
            ensure!(
                self.runtime.status().dsh_version.as_deref() == params["engine"].as_str(),
                "plugins/stale-update"
            );
            let original = ExpectedPackage {
                name: bundle["name"].as_str().unwrap_or_default(),
                version: bundle["version"].as_str().unwrap_or_default(),
            };
            verify_installed(&dir, &original).map_err(|_| anyhow!("plugins/stale-update"))?;
        }
        let stage = Stage::prepare(&self.dsh_home, &dir).await?;
        let mut args = plugin_add_args(stage.name(), spec, registry, params["saveExact"] == true);
        extensions::configure_install(&mut args, spec, stage.dir.path(), stage.pnpm.as_ref());
        self.run_cli(binary, args).await?;
        let after = manifest(stage.dir.path())?;
        let name = package_name_of_spec(spec)
            .filter(|name| registry_name(name))
            .or_else(|| {
                after["dependencies"]
                    .as_object()?
                    .iter()
                    .find_map(|(key, value)| {
                        (stage.original["dependencies"][key] != *value && registry_name(key))
                            .then(|| key.clone())
                    })
            });
        stage.verify(name.as_deref())?;
        let actual = name
            .as_deref()
            .and_then(|key| read_manifest(&stage.dir.path().join("node_modules").join(key)));
        ensure!(
            !actual
                .as_ref()
                .and_then(|p| p["name"].as_str())
                .is_some_and(crate::plugin_guard::standalone_app),
            "plugins/incompatible-version"
        );
        if let Some(package) = &actual
            && let (Some(name), Some(version)) =
                (package["name"].as_str(), package["version"].as_str())
            && let Some(runtime) = self
                .runtime
                .status()
                .dsh_version
                .as_deref()
                .and_then(parse_runtime_version)
        {
            ensure!(
                !extensions::incompatible_version(name, version, &runtime),
                "plugins/incompatible-version: {name}@{version}"
            );
        }
        let expected = pinned_package(spec).or_else(|| {
            let name = name.as_deref()?;
            let version = actual.as_ref()?["version"].as_str()?;
            (!is_local_spec(spec)).then_some(ExpectedPackage { name, version })
        });
        ensure!(
            expected.is_some() || is_local_spec(spec) || name.is_none(),
            "plugins/unconfirmed-install: {spec}"
        );
        if let Some(target) = &expected {
            verify_installed(stage.dir.path(), target)
                .map_err(|code| anyhow!("plugins/{code}: {spec}"))?;
        }
        self.confirm_profile(conn, profile).await?;
        let published = stage.publish(&dir)?;
        if let Some(target) = &expected {
            let row = updates::installed_bundle(conn, target.name)
                .await?
                .context("plugins/unconfirmed-install")?;
            ensure!(
                row["error"].is_null(),
                "plugins/{}: {}",
                row["error"]["code"],
                row["error"]["diagnostic"]
            );
            ensure!(
                row["version"] == target.version
                    && updating.is_none_or(|before| before["enabled"] == row["enabled"]),
                "plugins/unconfirmed-install: {spec}"
            );
        }
        published.commit();
        drop(lock);
        if let Some(bundle) = updating {
            return Ok(if bundle["enabled"] == true {
                json!({"application":"restart-required", "restartReason":"plugin-updated"})
            } else {
                json!({"application":"applied"})
            });
        }
        if let Some(name) = name.filter(|_| !is_local_spec(spec)) {
            self.update_install_line(format!("正在启用 {name}…"));
            let mut value = read_host(
                conn,
                "pluginManager/setBundleEnabled",
                json!({"name": name, "enabled":true}),
            )
            .await?;
            self.diagnose_activation(&name, &mut value);
            return Ok(value);
        }
        Ok(json!({"application":"restart-required", "restartReason":"plugin-installed"}))
    }

    pub(in crate::service) async fn remove_local_plugin(
        &self,
        conn: &DshConnection,
        profile: &str,
        name: &str,
    ) -> Result<Option<Value>> {
        let dir = self.dsh_home.join("profiles").join(profile);
        if !read_manifest(&dir).is_some_and(|m| m["dependencies"][name].is_string()) {
            return Ok(None);
        }
        ensure!(registry_name(name), "plugins/invalid-package");
        let binary = self
            .local_dsh_bin()
            .context("plugins/runtime-unavailable")?;
        let lock = ProfileLock::acquire(&dir).await?;
        let before = updates::installed_bundle(conn, name)
            .await?
            .context("plugins/not-installed")?;
        ensure!(
            before["removable"] == true
                && before["readOnlyReason"].is_null()
                && before["availability"] != "installation",
            "plugins/not-removable"
        );
        let mut stage = Stage::prepare(&self.dsh_home, &dir).await?;
        let args = ["plugin", "--profile", stage.name(), "remove", name, PEERS]
            .map(str::to_string)
            .to_vec();
        self.run_cli(&binary, args).await?;
        stage.verify(Some(name))?;
        let after = manifest(stage.dir.path())?;
        ensure!(
            after["dependencies"][name].is_null()
                && !after["dsh"]["profile"]["bundles"]
                    .as_array()
                    .is_some_and(|bundles| bundles.contains(&json!(name))),
            "plugins/remove-failed"
        );
        self.confirm_profile(conn, profile).await?;
        let mut result = json!({"application":"applied"});
        let enabled = before["enabled"] == true;
        let outcome: Result<()> = async {
            let _lock = if enabled {
                // The Host owns the running plugin and takes the same file lock.
                drop(lock);
                result = read_host(
                    conn,
                    "pluginManager/setBundleEnabled",
                    json!({"name":name,"enabled":false}),
                )
                .await?;
                ensure!(
                    matches!(
                        result["application"].as_str(),
                        Some("applied" | "restart-required")
                    ),
                    "plugins/disable-failed: {}",
                    result["error"]
                );
                if let Some(bundles) = stage.original["dsh"]["profile"]["bundles"].as_array_mut() {
                    bundles.retain(|v| v != name);
                }
                ProfileLock::acquire(&dir).await?
            } else {
                lock
            };
            self.confirm_profile(conn, profile).await?;
            let published = stage.publish(&dir)?;
            ensure!(
                updates::installed_bundle(conn, name).await?.is_none(),
                "plugins/remove-failed"
            );
            published.commit();
            Ok(())
        }
        .await;
        if let Err(error) = outcome {
            if enabled
                && let Some(row) = updates::installed_bundle(conn, name).await?
                && row["enabled"] == false
                && row["version"] == before["version"]
                && row["error"].is_null()
            {
                let restored = read_host(
                    conn,
                    "pluginManager/setBundleEnabled",
                    json!({"name":name,"enabled":true}),
                )
                .await?;
                ensure!(
                    restored["application"] != "failed",
                    "plugins/restore-failed: {error}: {}",
                    restored["error"]
                );
            }
            return Err(error);
        }
        Ok(Some(result))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[cfg(windows)]
    #[test]
    fn publication_preserves_locked_native_modules_and_rolls_back_changes() -> Result<()> {
        use std::os::windows::fs::OpenOptionsExt;
        let home = tempfile::tempdir()?;
        let profile = home.path().join("live");
        let native = "node_modules/@tailwindcss/oxide/native.node";
        let plugin = "node_modules/@deepseek-ai/sidechat/package.json";
        let populate = |dir: &Path, version: &str, binary: &str| -> Result<()> {
            fs::create_dir_all(dir.join("node_modules/@tailwindcss/oxide"))?;
            fs::create_dir_all(dir.join("node_modules/@deepseek-ai/sidechat"))?;
            fs::write(dir.join(native), binary)?;
            fs::write(dir.join(plugin), version)?;
            fs::write(
                dir.join("package.json"),
                serde_json::to_vec(&json!({"version": version}))?,
            )?;
            Ok(())
        };
        populate(&profile, "rc.1", "original")?;
        fs::write(profile.join("node_modules/.removed"), "old")?;
        let _lock = fs::OpenOptions::new()
            .read(true)
            .share_mode(3)
            .open(profile.join(native))?;
        let publish = |binary| -> Result<Publication> {
            let dir = tempfile::tempdir_in(home.path())?;
            populate(dir.path(), "rc.2", binary)?;
            fs::write(dir.path().join("node_modules/.added"), "new")?;
            Stage {
                dir,
                original: manifest(&profile)?,
                versions: Versions::new(),
                pnpm: None,
            }
            .publish(&profile)
        };
        let failed = publish("modified").err().expect("locked change must fail");
        assert!(failed.to_string().contains("native.node"), "{failed:#}");
        assert_eq!(fs::read_to_string(profile.join(plugin))?, "rc.1");
        let pending = publish("original")?;
        assert_eq!(fs::read_to_string(profile.join(plugin))?, "rc.2");
        assert!(!profile.join("node_modules/.removed").exists());
        drop(pending);
        assert_eq!(manifest(&profile)?["version"], "rc.1");
        assert_eq!(fs::read_to_string(profile.join(plugin))?, "rc.1");
        assert!(profile.join("node_modules/.removed").exists());
        assert!(!profile.join("node_modules/.added").exists());
        publish("original")?.commit();
        assert_eq!(manifest(&profile)?["version"], "rc.2");
        assert_eq!(fs::read_to_string(profile.join(plugin))?, "rc.2");
        assert_eq!(fs::read_to_string(profile.join(native))?, "original");
        Ok(())
    }

    #[test]
    fn publication_restores_modules_and_manifest_unless_confirmed() -> Result<()> {
        let home = tempfile::tempdir()?;
        let profile = crate::runtime::ensure_nsh_profile_dir(home.path(), "nsh", false)?;
        let original = manifest(&profile)?;
        fs::create_dir(profile.join("node_modules"))?;
        fs::write(profile.join("node_modules/marker"), "original")?;
        fs::write(profile.join(LOCKFILE), "previous")?;
        let dir = tempfile::tempdir_in(home.path())?;
        fs::create_dir(dir.path().join("node_modules"))?;
        fs::write(dir.path().join("package.json"), "{}")?;
        fs::write(dir.path().join(LOCKFILE), "new")?;
        fs::write(dir.path().join(WORKSPACE), "new")?;
        let stage = Stage {
            dir,
            original: original.clone(),
            versions: Versions::new(),
            pnpm: None,
        };
        let pending = stage.publish(&profile)?;
        assert_eq!(manifest(&profile)?, json!({}));
        drop(pending);
        assert_eq!(manifest(&profile)?, original);
        assert_eq!(fs::read_to_string(profile.join(LOCKFILE))?, "previous");
        assert_eq!(
            fs::read_to_string(profile.join("node_modules/marker"))?,
            "original"
        );
        assert!(!profile.join(WORKSPACE).exists());
        Ok(())
    }

    #[tokio::test]
    #[ignore = "requires DSH_BIN 0.4.0-rc.1 and registry access, uses a disposable profile"]
    async fn disposable_profile_repair_update_and_remove() -> Result<()> {
        let home = tempfile::tempdir()?;
        let dir = crate::runtime::ensure_nsh_profile_dir(home.path(), "nsh", false)?;
        let mut initial = manifest(&dir)?;
        let third = "dsh-third-kernel";
        let side = "@deepseek-ai/dsh-client-ui-sidechat";
        initial["dependencies"][third] = json!("0.4.4");
        fs::write(dir.join("package.json"), serde_json::to_vec(&initial)?)?;
        fs::write(
            dir.join(WORKSPACE),
            "packages:\n  - .\n# preserve this user setting\nnodeLinker: hoisted\n",
        )?;
        let svc = DshNshService::new(home.path().to_owned(), "nsh".into(), 0)?;
        svc.ensure_dsh_connected(false).await?;
        let conn = svc.host_connection().await?;
        let before = updates::installed_bundle(&conn, third)
            .await?
            .context("kernel missing")?;
        assert_eq!(before["enabled"], false);
        assert_eq!(before["version"], "0.4.4");
        let args = json!({"spec":format!("{side}@0.4.0-rc.1"), "saveExact":true});
        let install = svc.dispatch("plugins/install", args).await?;
        assert_ne!(install["application"], "failed", "{install}");
        let row = updates::installed_bundle(&conn, side)
            .await?
            .context("sidechat missing")?;
        assert_eq!(row["version"], "0.4.0-rc.1");
        #[cfg(windows)]
        {
            let metadata: Value =
                serde_json::from_slice(&fs::read(dir.join("node_modules/.modules.yaml"))?)?;
            assert_eq!(
                Path::new(metadata["virtualStoreDir"].as_str().unwrap()),
                dir.join("node_modules").join(".pnpm")
            );
        }
        let pkg = dir.join("node_modules").join(third).join("package.json");
        fs::rename(&pkg, dir.join("moved.json"))?;
        let inventory = svc.dispatch("plugins/bundles", json!({})).await?;
        let missing = inventory
            .as_array()
            .unwrap()
            .iter()
            .find(|r| r["name"] == third)
            .unwrap();
        assert_eq!(missing["version"], "0.4.4", "{missing}");
        assert_eq!(missing["update"], "registry", "{missing}");
        fs::write(
            dir.join(LOCKFILE),
            "lockfileVersion: '9.0'\nimporters: {}\n",
        )?;
        let update =
            json!({"spec":format!("{third}@0.5.1"), "saveExact":true, "engine":"0.4.0-rc.1"});
        repair_profile(home.path(), &dir).await?;
        let result = svc
            .install_plugin(&conn, "nsh", &update, Some(&before))
            .await?;
        assert_eq!(result["application"], "applied", "{result}");
        let updated = updates::installed_bundle(&conn, third)
            .await?
            .context("missing after update")?;
        assert_eq!(updated["version"], "0.5.1");
        assert_eq!(updated["enabled"], false);
        for name in [third, side] {
            let removed = svc.dispatch("plugins/remove", json!({"name":name})).await?;
            assert_ne!(removed["application"], "failed", "{removed}");
            assert!(updates::installed_bundle(&conn, name).await?.is_none());
            assert!(
                !manifest(&dir)?["dsh"]["profile"]["bundles"]
                    .as_array()
                    .unwrap()
                    .contains(&json!(name))
            );
        }
        assert!(fs::read_to_string(dir.join(WORKSPACE))?.contains("preserve this user setting"));
        svc.stop_dsh().await?;
        Ok(())
    }
}
