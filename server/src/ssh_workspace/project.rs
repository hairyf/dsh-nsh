//! DSH indexes workspaces by local paths. The empty local directory holds
//! session membership only. Source stays on the execution host.
use super::{RemoteHost, endpoint};
use crate::{
    connection::DshConnection, inject::registry::ssh_hosts_file, service::DshNshService,
    types::WorkspaceRecord,
};
use anyhow::{Context, Result, ensure};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::{
    collections::HashMap,
    fs,
    path::{Path, PathBuf},
    sync::{Arc, Mutex, Weak},
    time::Duration,
};

#[derive(Default)]
pub(crate) struct Registry {
    projects: Mutex<HashMap<String, Weak<Project>>>,
    config: Mutex<()>,
}

pub(super) struct Target {
    pub host: RemoteHost,
    pub file: Option<PathBuf>,
    pub handle: String,
}

type Verification = tokio::sync::OnceCell<tempfile::TempPath>;

pub(crate) struct Project {
    directory: PathBuf,
    home: Option<String>,
    verified: Mutex<Option<Arc<Verification>>>,
    handle: String,
    root: String,
    alternate: String,
}

pub(super) fn digest(input: &str) -> String {
    format!("{:x}", Sha256::digest(input.as_bytes()))
}

// Use the same SSH configuration for the workspace ops and DSH native agent.
pub(super) fn target(service: &DshNshService, host: &RemoteHost) -> Result<Target> {
    super::validate_host(host)?;
    if host.id.starts_with("config:") {
        return Ok(Target {
            host: host.clone(),
            file: None,
            handle: format!("ssh-{}", host.address),
        });
    }
    let file = ssh_hosts_file(&service.dsh_home, service.runtime.profile())?;
    let alias = format!("p{}", &digest(&endpoint(host))[..24]);
    service
        .ssh_projects
        .ensure_host(&file, &alias, Some(host))?;
    let mut destination = host.clone();
    destination.address = alias.clone();
    Ok(Target {
        host: destination,
        file: Some(file),
        handle: format!("nsh-{alias}"),
    })
}

pub(super) fn publish_password_alias(
    service: &DshNshService,
    alias: &str,
    broker: &mut super::password::Broker,
    target: &Target,
) -> Result<String> {
    let file =
        ssh_hosts_file(&service.dsh_home, service.runtime.profile())?.with_file_name("mux.conf");
    let dir = file.parent().context("ssh/invalid-path")?;
    broker.publish_route(dir, alias, &target.host.address, target.file.as_deref())?;
    service.ssh_projects.ensure_host(&file, alias, None)?;
    Ok(format!("nsh-mux-{alias}"))
}

pub(super) async fn register(
    service: &DshNshService,
    host: &RemoteHost,
    handle: String,
    alternate: String,
    root: &str,
    home: &str,
) -> Result<(Arc<Project>, Value)> {
    ensure!(
        root.starts_with('/') && !root.chars().any(char::is_control),
        "ssh/invalid-root"
    );
    let key =
        digest(&json!([service.runtime.profile(), host.id, endpoint(host), root]).to_string());
    let dir = std::path::absolute(service.dsh_home.join("dsh-nsh/ssh-projects").join(&key))?;
    let project = Arc::new(Project {
        directory: dir.clone(),
        home: (host.kind == "ssh").then(|| home.to_owned()),
        verified: Mutex::default(),
        handle,
        root: root.to_owned(),
        alternate,
    });
    {
        let mut active = service.ssh_projects.projects.lock().unwrap();
        active.retain(|_, p| p.strong_count() > 0);
        ensure!(!active.contains_key(&key), "ssh/already-open");
        active.insert(key.clone(), Arc::downgrade(&project));
    }
    if project.home.is_none() {
        let probe = async {
            let mut retries = 10;
            loop {
                let reply = service
                    .dispatch(
                        "dsh/rpc",
                        json!({
                            "method":"execHostOption/listDirectories",
                            "args":{"handle":project.handle,"path":project.root}
                        }),
                    )
                    .await;
                match reply {
                    Err(err) if retries > 0 && err.to_string().contains("unknown-host") => {
                        retries -= 1;
                        tokio::time::sleep(Duration::from_millis(150)).await;
                    }
                    other => return other,
                }
            }
        };
        let listing = tokio::time::timeout(Duration::from_secs(120), probe)
            .await
            .context("ssh/agent-timeout")?
            .map_err(|e| anyhow::anyhow!("ssh/agent-unavailable: {e}"))?;
        ensure!(
            listing["path"] == project.root && listing["home"] == home,
            "ssh/agent-target-mismatch"
        );
    }
    fs::create_dir_all(&dir)?;
    let provider = match host.kind.as_str() {
        "docker" => "Docker",
        "wsl" => "WSL",
        _ => "SSH",
    };
    let ws = service
        .dispatch(
            "workspaces/create",
            json!({
                "path":dir,"name":format!("{provider} · {} · {}",host.name,project.root)
            }),
        )
        .await?;
    ensure!(
        ws["path"].as_str().and_then(project_key).as_deref() == Some(key.as_str()),
        "ssh/invalid-workspace"
    );
    project.resume();
    Ok((project, ws))
}

pub(crate) fn project_key(path: &str) -> Option<String> {
    let mut parts = path.trim_end_matches(['/', '\\']).rsplit(['/', '\\']);
    let key = parts.next()?;
    (parts.next()?.eq_ignore_ascii_case("ssh-projects")
        && parts.next()?.eq_ignore_ascii_case("dsh-nsh")
        && key.len() == 64
        && key.bytes().all(|c| c.is_ascii_hexdigit()))
    .then(|| key.to_ascii_lowercase())
}

pub(crate) fn check_session_target(
    cwd: &str,
    workspace_id: Option<&str>,
    fields: &Value,
    workspaces: &[WorkspaceRecord],
) -> Result<()> {
    let expected = project_key(cwd);
    if let Some(path) = fields["cwd"].as_str() {
        ensure!(project_key(path) == expected, "ssh/session-target-mismatch");
    }
    if let Some(id) = fields["workspaceId"].as_str().or(workspace_id) {
        let workspace = workspaces.iter().find(|w| w.id == id);
        ensure!(
            workspace.and_then(|w| project_key(&w.path)) == expected
                && (expected.is_none() || workspace_id.is_none_or(|wanted| wanted == id)),
            "ssh/session-target-mismatch"
        );
    }
    Ok(())
}

impl Registry {
    fn ensure_host(&self, file: &Path, alias: &str, host: Option<&RemoteHost>) -> Result<()> {
        let _guard = self.config.lock().unwrap();
        let mut content = if file.try_exists()? {
            fs::read_to_string(file)?
        } else {
            String::new()
        };
        let header = format!("Host {alias}");
        if content.lines().any(|line| line == header) {
            return Ok(());
        }
        content.push_str(&format!("{header}\n"));
        if let Some(host) = host {
            content.push_str(&format!(
                "  HostName {}\n  Port {}\n",
                host.address, host.port
            ));
            if let Some(user) = host.username.as_deref().filter(|s| !s.is_empty()) {
                content.push_str(&format!("  User {user}\n"));
            }
            content.push_str("  StrictHostKeyChecking yes\n  BatchMode yes\n  ForwardAgent no\n  ClearAllForwardings yes\n  PermitLocalCommand no\n");
        }
        crate::store::write_atomic(file, content.as_bytes(), true)
    }

    pub(crate) fn resolve(
        &self,
        cwd: Option<&str>,
        workspace: Option<&str>,
    ) -> Result<Option<Weak<Project>>> {
        let from_cwd = cwd.and_then(project_key);
        let from_workspace = workspace.and_then(project_key);
        if from_cwd.is_some() && workspace.is_some() {
            ensure!(from_cwd == from_workspace, "ssh/session-target-mismatch");
        }
        let Some(key) = from_workspace.or(from_cwd) else {
            return Ok(None);
        };
        let projects = self.projects.lock().unwrap();
        let binding = projects
            .get(&key)
            .filter(|p| {
                p.upgrade()
                    .is_some_and(|project| project.verified.lock().unwrap().is_some())
            })
            .context("ssh/disconnected: reconnect the SSH project before sending")?;
        Ok(Some(binding.clone()))
    }
}

impl Project {
    pub(super) fn pause(&self) {
        *self.verified.lock().unwrap() = None;
    }

    pub(super) fn resume(&self) {
        *self.verified.lock().unwrap() = Some(Arc::default());
    }

    // The host reads the verified target outside the empty workspace. A new
    // connection gets a different file, removed when the project closes.
    fn publish_binding(&self) -> Result<tempfile::TempPath> {
        let file = self
            .directory
            .with_file_name(format!("{}.json", uuid::Uuid::new_v4().simple()));
        let record = json!({
            "project": self.directory.file_name().and_then(|s| s.to_str()).context("ssh/invalid-workspace")?,
            "handle": self.handle, "alternate": self.alternate, "cwd": self.root,
        });
        crate::store::write_atomic(&file, &serde_json::to_vec(&record)?, true)?;
        Ok(tempfile::TempPath::try_from_path(file)?)
    }

    pub(crate) async fn bind(
        binding: &Weak<Project>,
        conn: &DshConnection,
        sid: &str,
    ) -> Result<()> {
        // Opening files should not start the execution host. Check identity once,
        // just before handing tools their first session on this connection.
        let project = binding.upgrade().context("ssh/disconnected")?;
        let verified = project
            .verified
            .lock()
            .unwrap()
            .clone()
            .context("ssh/reconnecting")?;
        let home = project.home.clone();
        let handle = project.handle.clone();
        let root = project.root.clone();
        drop(project);
        let file = verified
            .get_or_try_init(|| async {
                if let Some(home) = home {
                    let listing = tokio::time::timeout(
                        Duration::from_secs(120),
                        conn.rpc_call(
                            "execHostOption/listDirectories",
                            json!({"handle":handle,"path":root}),
                        ),
                    )
                    .await
                    .context("ssh/agent-timeout")??;
                    ensure!(
                        listing["path"] == root && listing["home"] == home,
                        "ssh/agent-target-mismatch"
                    );
                }
                binding
                    .upgrade()
                    .context("ssh/disconnected")?
                    .publish_binding()
            })
            .await?;
        let token = file
            .file_stem()
            .and_then(|s| s.to_str())
            .context("ssh/invalid-workspace")?
            .to_owned();
        // Let pause remove the token even while the host is processing a bind.
        let generation = Arc::downgrade(&verified);
        drop(verified);
        let check_current = || -> Result<()> {
            let project = binding.upgrade().context("ssh/disconnected")?;
            let current = project.verified.lock().unwrap();
            ensure!(
                current
                    .as_ref()
                    .is_some_and(|cell| generation.ptr_eq(&Arc::downgrade(cell))),
                "ssh/reconnecting"
            );
            Ok(())
        };
        check_current()?;
        let target = super::call_ops(
            conn,
            &handle,
            &root,
            "bind",
            json!({"sessionId":sid,"binding":token}),
        )
        .await?;
        check_current()?;
        ensure!(
            target["kind"] == "exec-host" && target["id"] == handle && target["cwd"] == root,
            "ssh/agent-target-mismatch"
        );
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use axum::{
        Json, Router,
        routing::{get, post},
    };
    use std::sync::atomic::{AtomicUsize, Ordering};

    fn fixture() -> Arc<Project> {
        Arc::new(Project {
            directory: PathBuf::from("C:/home/dsh-nsh/ssh-projects").join(digest("build")),
            home: None,
            verified: Mutex::new(Some(Arc::default())),
            handle: "ssh-build".into(),
            alternate: "nsh-mux-mtest".into(),
            root: "/srv/app".into(),
        })
    }

    #[test]
    fn new_sessions_cannot_change_ssh_targets() -> Result<()> {
        let a = format!("C:/home/dsh-nsh/ssh-projects/{}", digest("a"));
        let b = format!("C:/home/dsh-nsh/ssh-projects/{}", digest("b"));
        let workspaces =
            [("a", a.as_str()), ("b", b.as_str()), ("local", "C:/repo")].map(|(id, path)| {
                WorkspaceRecord {
                    id: id.into(),
                    name: id.into(),
                    path: path.into(),
                    directories: vec![path.into()],
                    environment_id: None,
                    exec_host_id: None,
                    git_branch: None,
                    order: 0,
                }
            });
        let check = |path, id, fields| check_session_target(path, Some(id), &fields, &workspaces);
        check(&a, "a", json!({"cwd":a.to_uppercase(), "workspaceId":"a"}))?;
        check(&a, "a", json!({"sessionId":"created"}))?;
        check("C:/repo", "local", json!({"cwd":"C:/repo/subdir"}))?;
        for result in [
            check(&a, "a", json!({"cwd":b})),
            check(&a, "a", json!({"workspaceId":"b"})),
            check(&a, "a", json!({"workspaceId":"missing"})),
            check(&a, "a", json!({"cwd":"C:/repo"})),
            check("C:/repo", "local", json!({"cwd":a})),
            check("C:/repo", "local", json!({"workspaceId":"a"})),
        ] {
            assert_eq!(
                result.unwrap_err().to_string(),
                "ssh/session-target-mismatch"
            );
        }
        Ok(())
    }

    #[tokio::test]
    async fn disconnected_or_misrouted_projects_cannot_run_locally() -> Result<()> {
        let tmp = tempfile::tempdir()?;
        let service = DshNshService::new(tmp.path().into(), "test".into(), 0)?;
        let registry = &service.ssh_projects;
        let project = fixture();
        let id = digest("build");
        let path = format!(r"C:\home\dsh-nsh\ssh-projects\{id}");
        let upper = format!("{}/", path.to_ascii_uppercase().replace('\\', "/"));
        let other = format!("/home/dsh-nsh/ssh-projects/{}", digest("other"));
        assert!(registry.resolve(Some("C:/local"), None)?.is_none());
        assert!(registry.resolve(Some(&path), None).is_err());
        registry
            .projects
            .lock()
            .unwrap()
            .insert(id, Arc::downgrade(&project));
        assert!(registry.resolve(Some(&path), Some(&other)).is_err());
        assert!(registry.resolve(Some(&path), Some("C:/local")).is_err());
        assert!(registry.resolve(Some("C:/stale"), Some(&upper))?.is_some());
        assert!(registry.resolve(Some(&upper), Some(&path))?.is_some());
        let binding = registry.resolve(None, Some(&path))?.unwrap();
        project.pause();
        assert!(registry.resolve(None, Some(&path)).is_err());
        project.resume();
        for op in [
            "shell/run",
            "terminal/create",
            "agents/instructionsWrite",
            "git/review",
            "files/search",
            "files/image",
            "files/preview",
        ] {
            let err = service
                .dispatch(op, json!({"cwd":upper,"path":"test.txt"}))
                .await
                .unwrap_err();
            assert!(
                err.to_string().starts_with("ssh/remote-only"),
                "{op}: {err}"
            );
        }
        drop(project);
        assert!(binding.upgrade().is_none());
        assert!(registry.resolve(Some(&path), None).is_err());
        let err = service
            .dispatch("sessions/create", json!({"cwd":path}))
            .await
            .unwrap_err();
        assert!(err.to_string().starts_with("ssh/disconnected"), "{err}");
        Ok(())
    }

    #[tokio::test]
    async fn binds_first_turn_then_rechecks_without_retargeting() -> Result<()> {
        let calls = Arc::new(AtomicUsize::new(0));
        let counter = calls.clone();
        let tmp = tempfile::tempdir()?;
        let dir = tmp.path().to_owned();
        let mut project = fixture();
        Arc::get_mut(&mut project).unwrap().directory = dir.join(digest("build"));
        let binding = Arc::downgrade(&project);
        let pending = binding.clone();
        let bind = move |Json(req): Json<Value>| {
            let index = counter.fetch_add(1, Ordering::SeqCst);
            let dir = dir.clone();
            let pending = pending.clone();
            async move {
                assert_eq!(req["op"], "bind");
                assert_eq!(req["params"]["sessionId"], "s");
                let token = req["params"]["binding"].as_str().unwrap();
                let file = dir.join(format!("{token}.json"));
                let record: Value = serde_json::from_slice(&fs::read(&file).unwrap()).unwrap();
                assert_eq!(
                    record,
                    json!({
                        "project": digest("build"), "handle": "ssh-build",
                        "alternate": "nsh-mux-mtest", "cwd": "/srv/app"
                    })
                );
                let mut target = json!({"kind":"exec-host", "id":req["handle"], "cwd":req["root"]});
                if index == 2 {
                    target["id"] = json!("ssh-other");
                }
                if index == 3 {
                    target["cwd"] = json!("/tmp");
                }
                if index == 4 {
                    // The host already read the token when the connection changed.
                    let project = pending.upgrade().unwrap();
                    project.pause();
                    assert!(!file.exists());
                    project.resume();
                }
                Json(json!({"ok":true,"value":target}))
            }
        };
        let app = Router::new()
            .route(
                "/",
                get(|| async {
                    (
                        axum::http::StatusCode::SEE_OTHER,
                        [("set-cookie", "dsh-auth-test=local; Path=/")],
                        "",
                    )
                }),
            )
            .route(super::super::OPS_API, post(bind));
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await?;
        let addr = listener.local_addr()?;
        let task = tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
        let conn = DshConnection::connect(&format!("http://{addr}"), "test", true).await?;
        Project::bind(&binding, &conn, "s").await?;
        Project::bind(&binding, &conn, "s").await?;
        assert!(Project::bind(&binding, &conn, "s").await.is_err());
        assert!(Project::bind(&binding, &conn, "s").await.is_err());
        assert_eq!(calls.load(Ordering::SeqCst), 4);
        assert_eq!(fs::read_dir(tmp.path())?.count(), 1);
        let stale = Project::bind(&binding, &conn, "s").await.unwrap_err();
        assert_eq!(stale.to_string(), "ssh/reconnecting");
        assert_eq!(fs::read_dir(tmp.path())?.count(), 0);
        Project::bind(&binding, &conn, "s").await?;
        assert_eq!(fs::read_dir(tmp.path())?.count(), 1);
        drop(project);
        assert_eq!(fs::read_dir(tmp.path())?.count(), 0);
        task.abort();
        Ok(())
    }
}
