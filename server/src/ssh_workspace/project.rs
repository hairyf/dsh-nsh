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
    sync::{
        Arc, Mutex, Weak,
        atomic::{AtomicBool, Ordering},
    },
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

pub(crate) struct Project {
    home: Option<String>,
    verified: Mutex<Arc<tokio::sync::OnceCell<()>>>,
    handle: String,
    root: String,
    alternate: String,
    ready: AtomicBool,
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
    let project = Arc::new(Project {
        home: (host.kind == "ssh").then(|| home.to_owned()),
        verified: Mutex::default(),
        handle,
        root: root.to_owned(),
        alternate,
        ready: AtomicBool::new(false),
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
    let dir = std::path::absolute(service.dsh_home.join("dsh-nsh/ssh-projects").join(&key))?;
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
    project.ready.store(true, Ordering::Release);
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
                    .is_some_and(|project| project.ready.load(Ordering::Acquire))
            })
            .context("ssh/disconnected: reconnect the SSH project before sending")?;
        Ok(Some(binding.clone()))
    }
}

impl Project {
    pub(super) fn pause(&self) {
        self.ready.store(false, Ordering::Release);
        *self.verified.lock().unwrap() = Arc::default();
    }

    pub(super) fn resume(&self) {
        self.ready.store(true, Ordering::Release);
    }

    fn selected(&self, state: &Value) -> Result<bool> {
        ensure!(
            state["hosts"]
                .as_array()
                .is_some_and(|hosts| hosts.iter().any(|h| h["handle"] == self.handle)),
            "ssh/agent-host-unavailable"
        );
        if state.get("selection") == Some(&Value::Null) {
            return Ok(false);
        }
        if state["selection"]["host"] == self.alternate && state["selection"]["cwd"] == self.root {
            return Ok(false);
        }
        ensure!(
            state["selection"]["host"] == self.handle && state["selection"]["cwd"] == self.root,
            "ssh/agent-target-mismatch"
        );
        Ok(true)
    }

    pub(crate) async fn bind(
        binding: &Weak<Project>,
        conn: &DshConnection,
        sid: &str,
    ) -> Result<()> {
        // Opening files should not start the execution host. Check identity once,
        // just before handing tools their first session on this connection.
        let project = binding.upgrade().context("ssh/disconnected")?;
        ensure!(project.ready.load(Ordering::Acquire), "ssh/reconnecting");
        let verified = project.verified.lock().unwrap().clone();
        let home = project.home.clone();
        let request = json!({"handle":project.handle,"path":project.root});
        drop(project);
        if let Some(home) = home {
            verified
                .get_or_try_init(|| async {
                    let listing = tokio::time::timeout(
                        Duration::from_secs(120),
                        conn.rpc_call("execHostOption/listDirectories", request.clone()),
                    )
                    .await
                    .context("ssh/agent-timeout")??;
                    ensure!(
                        listing["path"] == request["path"] && listing["home"] == home,
                        "ssh/agent-target-mismatch"
                    );
                    Ok::<(), anyhow::Error>(())
                })
                .await?;
        }
        let args = json!({"sessionId":sid});
        let state = conn.rpc_call("execHostOption/state", args.clone()).await?;
        let project = binding.upgrade().context("ssh/disconnected")?;
        ensure!(
            Arc::ptr_eq(&verified, &project.verified.lock().unwrap()),
            "ssh/reconnecting"
        );
        if !project.selected(&state)? {
            let selection = json!({"sessionId":sid,"handle":project.handle,"cwd":project.root});
            drop(project);
            conn.rpc_call("execHostOption/setSelection", selection)
                .await?;
            let state = conn.rpc_call("execHostOption/state", args).await?;
            ensure!(
                binding
                    .upgrade()
                    .context("ssh/disconnected")?
                    .selected(&state)?,
                "ssh/agent-not-selected"
            );
        }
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
            home: None,
            verified: Mutex::default(),
            handle: "ssh-build".into(),
            alternate: "nsh-mux-mtest".into(),
            ready: AtomicBool::new(true),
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
        project.ready.store(false, Ordering::Release);
        assert!(registry.resolve(None, Some(&path)).is_err());
        project.ready.store(true, Ordering::Release);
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

    #[test]
    fn selection_must_match_both_host_and_directory() {
        let project = fixture();
        let hosts = json!([{"handle":project.handle}]);
        let previous_login =
            json!({"hosts":hosts,"selection":{"host":project.alternate,"cwd":project.root}});
        assert!(!project.selected(&previous_login).unwrap());
        for invalid in [
            json!({"hosts":hosts,"selection":{"host":project.alternate,"cwd":"/other"}}),
            json!({}),
            json!({"hosts":[],"selection":null}),
            json!({"hosts":hosts,"selection":{"host":"ssh-other","cwd":project.root}}),
            json!({"hosts":hosts,"selection":{"host":project.handle,"cwd":"/tmp"}}),
            json!({"hosts":hosts}),
        ] {
            assert!(project.selected(&invalid).is_err(), "{invalid}");
        }
    }

    #[tokio::test]
    async fn binds_first_turn_then_rechecks_without_retargeting() -> Result<()> {
        let calls = Arc::new(AtomicUsize::new(0));
        let counter = calls.clone();
        let app = Router::new().route("/",get(|| async {
            (axum::http::StatusCode::SEE_OTHER,[("set-cookie","dsh-auth-test=local; Path=/")],"")
        })).route("/api/execHostOption/{method}",post(move |Json(req): Json<Value>|{
            let index = counter.fetch_add(1, Ordering::SeqCst);
            async move {
                let selection = json!({"host":"ssh-build","cwd":"/srv/app"});
                let args = &req["payload"]["args"];
                let result = if index==1 {
                    assert_eq!(req["method"],"execHostOption/setSelection");
                    assert_eq!(*args,json!({"sessionId":"s","handle":"ssh-build","cwd":"/srv/app"}));
                    selection
                } else {
                    assert_eq!(req["method"],"execHostOption/state");
                    assert_eq!(*args,json!({"sessionId":"s"}));
                    let selection = match index {
                        0 => Value::Null,
                        2 | 3 => selection,
                        _ => json!({"host":"ssh-other","cwd":"/srv/app"}),
                    };
                    json!({"hosts":[{"handle":"ssh-build"}],"selection":selection})
                };
                Json(json!({"type":"server-response","rpcId":req["rpcId"],"result":{"ok":true,"value":result}}))
            }
        }));
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await?;
        let addr = listener.local_addr()?;
        let task = tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
        let conn = DshConnection::connect(&format!("http://{addr}"), "test", true).await?;
        let project = fixture();
        let binding = Arc::downgrade(&project);
        Project::bind(&binding, &conn, "s").await?;
        Project::bind(&binding, &conn, "s").await?;
        assert!(Project::bind(&binding, &conn, "s").await.is_err());
        assert_eq!(calls.load(Ordering::SeqCst), 5);
        task.abort();
        Ok(())
    }
}
