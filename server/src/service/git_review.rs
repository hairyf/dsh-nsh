//! Workspace Git review. Paths are literal, repository-relative porcelain paths.
use super::{DshNshService, require_str};
use anyhow::{Context, Result, bail, ensure};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::{
    collections::BTreeMap,
    fs::{self, File},
    io::Read,
    path::{Component, Path, PathBuf},
    process::{Command, Stdio},
};

const MIB: usize = 1024 * 1024;
const MAX_FILES: usize = 250;
const REFRESH: &str = "The working tree or index changed. Refresh the review.";

impl DshNshService {
    pub(super) async fn git_review(&self, action: &str, params: Value) -> Result<Value> {
        let cwd = PathBuf::from(require_str(&params, "cwd")?);
        ensure!(
            crate::ssh_workspace::project::project_key(&cwd.to_string_lossy()).is_none(),
            "ssh/remote-only: use the connected SSH workspace"
        );
        let writing = matches!(action, "git/reviewStage" | "git/reviewCommit");
        let mut session_dir = None;
        if writing {
            let mut permission = self.settings().default_permission;
            if let Some(id) = params["sessionId"].as_str() {
                let live = self
                    .reducers
                    .lock()
                    .unwrap()
                    .get(id)
                    .map(|v| (v.state.permission.clone(), v.state.cwd.clone()));
                (permission, session_dir) = live
                    .or_else(|| {
                        self.state
                            .lock()
                            .unwrap()
                            .local_sessions
                            .iter()
                            .find(|s| s.id == id)
                            .map(|s| (s.permission.clone(), s.cwd.clone()))
                    })
                    .context(
                        "Session unavailable; reload the session before editing Git changes",
                    )?;
            }
            ensure!(
                permission != "read-only",
                "Git writes are not allowed in read-only mode"
            );
        }
        let action = action.to_owned();
        tokio::task::spawn_blocking(move || {
            if let Some(dir) = session_dir {
                ensure!(
                    fs::canonicalize(dir)? == fs::canonicalize(&cwd)?,
                    "Session workspace changed"
                );
            }
            let Some(root) = review_root(&cwd)? else {
                ensure!(action == "git/review", "Not a Git repository");
                return Ok(
                    json!({"isRepo":false,"root":cwd,"branch":"","fingerprint":"","files":[]}),
                );
            };
            let prefix = line(&cwd, &["rev-parse", "--show-prefix"])?;
            ensure!(
                root.join(&prefix).canonicalize()? == cwd.canonicalize()?,
                "Invalid Git workspace"
            );
            let repo = Repo { root, prefix };
            if action == "git/reviewStats" {
                return repo.stats();
            }
            let state = repo.snapshot()?;
            match action.as_str() {
                "git/reviewCommit" => repo.commit(state, &params),
                "git/reviewStage" | "git/reviewContext" => {
                    let path = require_str(&params, "path")?;
                    let change = state
                        .files
                        .get(&path)
                        .context("Not a changed workspace file")?;
                    if action == "git/reviewStage" {
                        let stage = params["stage"].as_bool().context("Missing stage flag")?;
                        ensure!(
                            if stage {
                                change.unstaged()
                            } else {
                                change.staged()
                            },
                            "Change no longer available"
                        );
                        let args = if stage {
                            vec!["add", "-A", "--", &path]
                        } else if state.initial {
                            vec!["rm", "--cached", "-f", "--", &path]
                        } else {
                            vec!["restore", "--staged", "--", &path]
                        };
                        line(&repo.root, &args)?;
                        Ok(json!({"ok":true}))
                    } else {
                        repo.context(&path, &params)
                    }
                }
                _ => repo.review(state, &params),
            }
        })
        .await?
    }
}

fn git(cwd: &Path) -> Command {
    let mut cmd = Command::new("git");
    cmd.current_dir(cwd)
        .args(["--no-optional-locks", "--literal-pathspecs", "--no-pager"])
        .env("GIT_TERMINAL_PROMPT", "0")
        .stdin(Stdio::null());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x08000000);
    }
    cmd
}

fn read_limit(input: impl Read, limit: usize) -> Result<Vec<u8>> {
    let mut bytes = Vec::new();
    input.take(limit as u64 + 1).read_to_end(&mut bytes)?;
    Ok(bytes)
}

// Drain both pipes, retaining only bounded output. Don't terminate writes on a noisy hook.
fn capture(cmd: &mut Command, limit: usize) -> Result<std::process::Output> {
    let mut child = cmd.stdout(Stdio::piped()).stderr(Stdio::piped()).spawn()?;
    let mut stderr = child.stderr.take().unwrap();
    let worker = std::thread::spawn(move || -> Result<_> {
        let bytes = read_limit(&mut stderr, 8192)?;
        std::io::copy(&mut stderr, &mut std::io::sink())?;
        Ok(bytes)
    });
    let mut stdout = child.stdout.take().unwrap();
    let bytes = read_limit(&mut stdout, limit)?;
    std::io::copy(&mut stdout, &mut std::io::sink())?;
    let status = child.wait()?;
    Ok(std::process::Output {
        status,
        stdout: bytes,
        stderr: worker.join().unwrap()?,
    })
}

fn output(cmd: &mut Command, limit: usize, no_index: bool) -> Result<Vec<u8>> {
    let result = capture(cmd, limit)?;
    let status = result.status;
    ensure!(
        status.success() || (no_index && status.code() == Some(1)),
        "Git failed ({status}): {}",
        String::from_utf8_lossy(&result.stderr).trim()
    );
    Ok(result.stdout)
}

fn review_root(cwd: &Path) -> Result<Option<PathBuf>> {
    let result = capture(
        git(cwd)
            .env("LC_ALL", "C")
            .args(["rev-parse", "--show-toplevel"]),
        MIB,
    )?;
    if result.status.success() {
        ensure!(result.stdout.len() <= MIB, "Git output too large");
        return Ok(Some(PathBuf::from(
            String::from_utf8(result.stdout)?.trim_end_matches(['\r', '\n']),
        )));
    }
    let error = String::from_utf8_lossy(&result.stderr);
    // A damaged .git directory can produce the same diagnostic as an ordinary folder.
    if result.status.code() == Some(128)
        && (error.trim() == "fatal: not a git repository (or any of the parent directories): .git"
            || error.starts_with("fatal: not a git repository (or any parent up to mount point "))
        && cwd.canonicalize()?.ancestors().all(|parent| {
            parent
                .join(".git")
                .symlink_metadata()
                .is_err_and(|err| err.kind() == std::io::ErrorKind::NotFound)
        })
    {
        return Ok(None);
    }
    bail!("Git failed ({}): {}", result.status, error.trim())
}

fn line(cwd: &Path, args: &[&str]) -> Result<String> {
    let bytes = output(git(cwd).args(args), MIB, false)?;
    ensure!(bytes.len() <= MIB, "Git output too large");
    Ok(String::from_utf8(bytes)?
        .trim_end_matches(['\r', '\n'])
        .to_owned())
}

struct Repo {
    root: PathBuf,
    prefix: String,
}

#[test]
fn review_root_distinguishes_unversioned_and_broken_directories() -> Result<()> {
    let dir = tempfile::tempdir()?;
    let nested = dir.path().join("subdir");
    fs::create_dir(&nested)?;
    assert!(review_root(&nested)?.is_none());
    fs::create_dir(dir.path().join(".git"))?;
    assert!(review_root(&nested).is_err());
    line(dir.path(), &["init", "--quiet"])?;
    assert_eq!(
        review_root(&nested)?.unwrap().canonicalize()?,
        dir.path().canonicalize()?
    );
    fs::write(dir.path().join(".git/config"), "[broken")?;
    assert!(review_root(&nested).is_err());
    assert!(review_root(&dir.path().join("missing")).is_err());
    Ok(())
}
struct Snapshot {
    files: BTreeMap<String, Change>,
    initial: bool,
    branch: String,
    fingerprint: String,
    outside_index: bool,
}
struct Change {
    x: char,
    y: char,
}
impl Change {
    fn staged(&self) -> bool {
        self.x != '.'
    }
    fn unstaged(&self) -> bool {
        self.y != '.'
    }
}

fn scope(params: &Value) -> Result<&str> {
    let value = params["scope"].as_str().unwrap_or("all");
    ensure!(
        matches!(value, "all" | "staged" | "unstaged"),
        "Invalid review scope"
    );
    Ok(value)
}

// Git's C-style quoting with core.quotePath=false.
fn quote_path(prefix: &str, path: &str) -> String {
    let mut result = format!("{prefix}{path}");
    if path
        .bytes()
        .any(|b| b.is_ascii_control() || matches!(b, b'"' | b'\\'))
    {
        result = format!("\"{prefix}");
        for c in path.chars() {
            match c {
                '\x07' => result.push_str("\\a"),
                '\x08' => result.push_str("\\b"),
                '\t' => result.push_str("\\t"),
                '\n' => result.push_str("\\n"),
                '\x0b' => result.push_str("\\v"),
                '\x0c' => result.push_str("\\f"),
                '\r' => result.push_str("\\r"),
                '\\' => result.push_str("\\\\"),
                '"' => result.push_str("\\\""),
                c if c.is_ascii_control() => result.push_str(&format!("\\{:03o}", c as u32)),
                _ => result.push(c),
            }
        }
        result.push('"');
    }
    result
}

impl Repo {
    fn status(&self) -> Result<Snapshot> {
        // v2 includes the HEAD object, index blob ids and modes, even for partial staging.
        let data = output(
            git(&self.root).args([
                "status",
                "--porcelain=v2",
                "--branch",
                "--no-ahead-behind",
                "--no-renames",
                "--untracked-files=all",
                "-z",
            ]),
            2 * MIB,
            false,
        )?;
        ensure!(
            data.len() <= 2 * MIB,
            "Repository status too large for review"
        );
        let mut hash = Sha256::new();
        hash.update(self.root.as_os_str().as_encoded_bytes());
        hash.update([0]);
        hash.update(self.prefix.as_bytes());
        hash.update(&data);
        let mut files = BTreeMap::new();
        let mut outside_index = false;
        let mut branch = String::new();
        let mut initial = false;
        for record in std::str::from_utf8(&data)?.split_terminator('\0') {
            if let Some(name) = record.strip_prefix("# branch.head ") {
                branch = name.to_owned();
                continue;
            }
            if record.starts_with('#') {
                initial |= record == "# branch.oid (initial)";
                continue;
            }
            let (x, y, path) = if let Some(path) = record.strip_prefix("? ") {
                ('.', '?', path)
            } else {
                let n = match record.as_bytes().first() {
                    Some(b'1') => 9,
                    Some(b'u') => 11,
                    _ => bail!("Unexpected Git status"),
                };
                let path = record
                    .splitn(n, ' ')
                    .nth(n - 1)
                    .context("Invalid Git record")?;
                if n == 11 {
                    ('U', 'U', path)
                } else {
                    (
                        record.as_bytes()[2] as char,
                        record.as_bytes()[3] as char,
                        path,
                    )
                }
            };
            if !path.starts_with(&self.prefix) {
                outside_index |= x != '.';
                continue;
            }
            ensure!(
                Path::new(path)
                    .components()
                    .all(|p| matches!(p, Component::Normal(_))),
                "Invalid Git path"
            );
            // A staged deletion can have an untracked replacement at the same path.
            let entry = files.entry(path.to_owned()).or_insert(Change { x, y });
            if x != '.' {
                entry.x = x;
            }
            if y != '.' {
                entry.y = y;
            }
            ensure!(files.len() <= 10000, "Too many changed files to count");
        }
        Ok(Snapshot {
            files,
            branch,
            initial,
            outside_index,
            fingerprint: format!("{:x}", hash.finalize()),
        })
    }
    fn snapshot(&self) -> Result<Snapshot> {
        let mut state = self.status()?;
        ensure!(
            state.files.len() <= MAX_FILES,
            "Too many changed files to review (limit {MAX_FILES})"
        );
        let mut hash = Sha256::new();
        hash.update(&state.fingerprint);
        let workspace = self.root.join(&self.prefix).canonicalize()?;
        let mut budget = 256 * MIB;
        for path in state.files.keys() {
            let absolute = self.root.join(path);
            let meta = match absolute.symlink_metadata() {
                Err(e) if e.kind() == std::io::ErrorKind::NotFound => {
                    hash.update([0]);
                    continue;
                }
                other => other?,
            };
            ensure!(
                absolute
                    .parent()
                    .unwrap()
                    .canonicalize()?
                    .starts_with(&workspace),
                "File outside repository"
            );
            if meta.is_symlink() {
                hash.update([1]);
                hash.update(Sha256::digest(
                    fs::read_link(absolute)?.as_os_str().as_encoded_bytes(),
                ));
            } else {
                ensure!(
                    meta.is_file(),
                    "Review of submodules or directory replacements is unsupported: {path}"
                );
                ensure!(
                    meta.len() <= budget as u64,
                    "Changed files exceed 256 MiB review limit"
                );
                let mut digest = Sha256::new();
                let size = std::io::copy(
                    &mut File::open(absolute)?.take(budget as u64 + 1),
                    &mut digest,
                )?;
                ensure!(size == meta.len(), REFRESH);
                budget -= size as usize;
                hash.update([2]);
                hash.update(digest.finalize());
            }
        }
        state.fingerprint = format!("{:x}", hash.finalize());
        Ok(state)
    }

    fn pathspec(&self) -> &str {
        if self.prefix.is_empty() {
            "."
        } else {
            &self.prefix
        }
    }

    // Overview never computes a fingerprint or builds a patch. Count untracked
    // text directly, with a bounded read budget rather than invoking Git per file.
    fn stats(&self) -> Result<Value> {
        let state = self.status()?;
        let mut added = 0usize;
        let mut removed = 0usize;
        if !state.initial && state.files.values().any(|c| c.staged() || c.y != '?') {
            let data = output(
                git(&self.root).args([
                    "diff",
                    "--no-color",
                    "--no-ext-diff",
                    "--no-textconv",
                    "--no-renames",
                    "--numstat",
                    "-z",
                    "HEAD",
                    "--",
                    self.pathspec(),
                ]),
                2 * MIB,
                false,
            )?;
            ensure!(data.len() <= 2 * MIB, "Git statistics too large");
            for record in std::str::from_utf8(&data)?.split_terminator('\0') {
                let mut fields = record.splitn(3, '\t');
                added += fields
                    .next()
                    .and_then(|s| s.parse::<usize>().ok())
                    .unwrap_or(0);
                removed += fields
                    .next()
                    .and_then(|s| s.parse::<usize>().ok())
                    .unwrap_or(0);
            }
        }
        let workspace = self.root.join(&self.prefix).canonicalize()?;
        let mut budget = 16 * MIB;
        for (path, change) in &state.files {
            if !(state.initial || change.y == '?') || change.y == 'D' {
                continue;
            }
            let absolute = self.root.join(path);
            let meta = absolute.symlink_metadata()?;
            if meta.is_symlink() {
                added += 1;
                continue;
            }
            if !meta.is_file()
                || meta.len() > budget as u64
                || !absolute.canonicalize()?.starts_with(&workspace)
            {
                continue;
            }
            let data = read_limit(File::open(absolute)?, budget)?;
            budget = budget.saturating_sub(data.len());
            if !data.iter().take(8000).any(|b| *b == 0) {
                added += data.split_inclusive(|b| *b == b'\n').count();
            }
        }
        Ok(json!({"added":added,"removed":removed,"files":state.files.len()}))
    }

    // Pin both prefixes and non-ASCII quoting, then match whole headers against
    // known paths. Splitting on spaces or " b/" would corrupt valid filenames.
    fn tracked_patches(
        &self,
        state: &Snapshot,
        scope: &str,
        args: &[&str],
    ) -> Result<Option<BTreeMap<String, Vec<u8>>>> {
        let mut headers = BTreeMap::new();
        for (path, change) in &state.files {
            if (scope == "staged" && !change.staged())
                || (scope == "unstaged" && !change.unstaged())
                || (scope == "all" && state.initial)
                || (scope != "staged" && change.y == '?' && !change.staged())
            {
                continue;
            }
            if change.x == 'U' {
                return Ok(None);
            }
            let header = format!(
                "diff --git {} {}\n",
                quote_path("a/", path),
                quote_path("b/", path)
            );
            headers.insert(header.into_bytes(), path);
        }
        let mut patches = BTreeMap::new();
        if headers.is_empty() {
            return Ok(Some(patches));
        }
        let raw = output(
            git(&self.root).args(args).args(["--", self.pathspec()]),
            8 * MIB,
            false,
        )?;
        if raw.len() > 8 * MIB {
            return Ok(None);
        }
        let mut offset = 0;
        let mut boundaries = Vec::new();
        for line in raw.split_inclusive(|b| *b == b'\n') {
            if line.starts_with(b"diff --git ") {
                let Some(&path) = headers.get(line) else {
                    return Ok(None);
                };
                boundaries.push((offset, path));
            } else if offset == 0 {
                return Ok(None);
            }
            offset += line.len();
        }
        for (i, &(start, path)) in boundaries.iter().enumerate() {
            let end = boundaries.get(i + 1).map_or(raw.len(), |entry| entry.0);
            patches
                .entry(path.clone())
                .or_insert_with(Vec::new)
                .extend_from_slice(&raw[start..end]);
        }
        Ok(Some(patches))
    }

    fn review(&self, state: Snapshot, params: &Value) -> Result<Value> {
        let scope = scope(params)?;
        let mut files = Vec::new();
        let mut base = vec![
            "-c",
            "core.quotePath=false",
            "diff",
            "--no-color",
            "--no-ext-diff",
            "--no-textconv",
            "--no-renames",
            "--unified=3",
            "--src-prefix=a/",
            "--dst-prefix=b/",
        ];
        if params["ignoreWhitespace"] == true {
            base.push("-w");
        }
        let mut tracked = base.clone();
        match scope {
            "staged" => tracked.push("--cached"),
            "all" => tracked.push("HEAD"),
            _ => (),
        }
        let mut patches = self.tracked_patches(&state, scope, &tracked)?;
        let mut budget = 4 * MIB;
        for (path, change) in &state.files {
            let staged = change.staged();
            let unstaged = change.unstaged();
            if (scope == "staged" && !staged) || (scope == "unstaged" && !unstaged) {
                continue;
            }
            let status = match scope {
                "staged" => change.x,
                "unstaged" => change.y,
                _ if change.x == 'D' && change.y == '?' => 'M',
                _ if change.x == 'A' || !unstaged => change.x,
                _ => change.y,
            };
            let new_file =
                scope != "staged" && (change.y == '?' || (scope == "all" && state.initial));
            let limit = budget.min(512 * 1024);
            let mut bytes = if limit == 0 || (new_file && change.y == 'D') {
                Vec::new()
            } else if new_file {
                output(
                    git(&self.root)
                        .args(&base)
                        .args(["--no-index", "--", "/dev/null", path]),
                    limit,
                    true,
                )?
            } else if let Some(map) = patches.as_mut() {
                map.remove(path).unwrap_or_default()
            } else {
                output(
                    git(&self.root).args(&tracked).args(["--", path]),
                    limit,
                    false,
                )?
            };
            let truncated = limit == 0 || bytes.len() > limit;
            bytes.truncate(limit);
            budget -= bytes.len();
            let patch = String::from_utf8_lossy(&bytes);
            let mut added = 0;
            let mut removed = 0;
            let mut binary = false;
            let mut hunk = false;
            for line in patch.lines() {
                if line.starts_with("diff --git ") {
                    hunk = false;
                }
                if line.starts_with("@@ ") {
                    hunk = true;
                }
                if line.starts_with("Binary files ") {
                    binary = true;
                }
                if hunk {
                    added += usize::from(line.starts_with('+'));
                    removed += usize::from(line.starts_with('-'));
                }
            }
            files.push(json!({"path":path,"status":status,"staged":staged,"unstaged":unstaged,"added":added,"removed":removed,"binary":binary,"truncated":truncated,"patch":patch}));
        }
        if !state.files.is_empty() {
            ensure!(self.snapshot()?.fingerprint == state.fingerprint, REFRESH);
        }
        Ok(
            json!({"root":self.root,"branch":state.branch,"fingerprint":state.fingerprint,"files":files}),
        )
    }

    fn context(&self, path: &str, params: &Value) -> Result<Value> {
        let start = params["start"].as_u64().context("Missing start line")?;
        let end = params["end"].as_u64().context("Missing end line")?;
        ensure!(
            start > 0 && end >= start && end - start < 2000,
            "Invalid context range (maximum 2000 lines)"
        );
        let bytes = if scope(params)? == "staged" {
            output(
                git(&self.root).args(["cat-file", "blob", &format!(":0:{path}")]),
                16 * MIB,
                false,
            )?
        } else {
            let file = self.root.join(path);
            ensure!(
                file.symlink_metadata()?.is_file()
                    && file
                        .canonicalize()?
                        .starts_with(self.root.join(&self.prefix).canonicalize()?),
                "Not a regular workspace file"
            );
            read_limit(File::open(file)?, 16 * MIB)?
        };
        ensure!(
            bytes.len() <= 16 * MIB && !bytes.contains(&0),
            "Context unavailable for binary or large file"
        );
        let text = String::from_utf8_lossy(&bytes);
        let lines = text
            .lines()
            .skip(usize::try_from(start - 1)?)
            .take((end - start + 1) as usize)
            .collect::<Vec<_>>();
        ensure!(
            lines.iter().map(|s| s.len()).sum::<usize>() <= MIB,
            "Context too large"
        );
        Ok(json!({"lines":lines}))
    }
}

// Use a private index for add + commit, leaving the original staging intact on
// hook failure. Hold Git's standard index lock until the private index is installed.
struct RemoveOnDrop(PathBuf);
impl Drop for RemoveOnDrop {
    fn drop(&mut self) {
        let _ = fs::remove_file(&self.0);
    }
}

impl Repo {
    fn commit(&self, state: Snapshot, params: &Value) -> Result<Value> {
        let expected = require_str(params, "expected")?;
        let message = require_str(params, "message")?;
        ensure!(message.len() <= 16 * 1024, "Commit message too long");
        let all = params["includeUnstaged"]
            .as_bool()
            .context("Missing includeUnstaged flag")?;
        ensure!(state.fingerprint == expected, REFRESH);
        ensure!(
            !state.outside_index,
            "There are staged changes outside this workspace. Review them at repository root first."
        );
        ensure!(
            state.files.values().any(|c| all || c.staged()),
            "Nothing to commit"
        );
        ensure!(
            !state.files.values().any(|c| c.x == 'U'),
            "Resolve conflicts before committing"
        );
        let git_dir = PathBuf::from(line(&self.root, &["rev-parse", "--absolute-git-dir"])?);
        for name in [
            "MERGE_HEAD",
            "CHERRY_PICK_HEAD",
            "REVERT_HEAD",
            "rebase-merge",
            "rebase-apply",
            "sequencer",
        ] {
            ensure!(
                !git_dir.join(name).try_exists()?,
                "Complete the in-progress Git operation first"
            );
        }
        let index = self
            .root
            .join(line(&self.root, &["rev-parse", "--git-path", "index"])?);
        let mut lock_path = index.as_os_str().to_os_string();
        lock_path.push(".lock");
        drop(File::create_new(&lock_path).context("Git index is busy")?);
        let _lock = RemoveOnDrop(lock_path.into());
        let candidate =
            RemoveOnDrop(index.with_file_name(format!("review-index-{}", uuid::Uuid::new_v4())));
        if index.try_exists()? {
            fs::copy(&index, &candidate.0)?;
        }
        let run = |args: &[&str]| -> Result<()> {
            output(
                git(&self.root)
                    .env("GIT_INDEX_FILE", &candidate.0)
                    .args(args),
                8192,
                false,
            )?;
            Ok(())
        };
        if all {
            for (path, change) in &state.files {
                if change.unstaged() {
                    run(&["add", "-A", "--", path])?;
                }
            }
        }
        ensure!(self.snapshot()?.fingerprint == expected, REFRESH);
        run(&["commit", "-m", &message])?;
        fs::rename(&candidate.0, &index).context(
            "Commit succeeded but index could not be updated. Check Git status before retrying.",
        )?;
        let hash = line(&self.root, &["rev-parse", "HEAD"])?;
        Ok(json!({"hash":hash}))
    }
}
