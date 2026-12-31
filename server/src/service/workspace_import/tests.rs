use super::*;
use std::fs;

fn session(home: &Path, group: &str, cwd: &Path, id: &str, parent: Option<&str>) -> Result<()> {
    let dir = home.join("sessions").join(group).join(id);
    fs::create_dir_all(&dir)?;
    let mut header = json!({"type":"session","version":4,"id":id,"cwd":cwd,"createdAt":1,"isSeeded":false,"delegationDepth":0});
    if let Some(id) = parent {
        header["parentSession"] = json!(id);
    }
    fs::write(dir.join("session.v4.jsonl"), format!("{header}\n"))?;
    Ok(())
}

#[test]
fn preview_keeps_empty_projects_and_only_copies_the_selected_tree() -> Result<()> {
    let temp = tempfile::tempdir()?;
    let root = temp.path();
    #[cfg(unix)]
    let root = root.canonicalize()?;
    let source = root.join("source");
    let target = root.join("target");
    let project = temp.path().join("项目");
    let other = temp.path().join("empty");
    for path in [&target, &project, &other, &source.join("storages")] {
        fs::create_dir_all(path)?;
    }
    let registry = json!({
        "global":{"workspaceIds":["main","empty","missing","remote"]},
        "tables":{"workspaces":{
            "main":{"path":project,"title":"示例"},
            "empty":{"path":other},
            "missing":{"path":temp.path().join("gone")},
            "remote":{"path":temp.path(),"execHostId":"remote"}
        }}
    });
    fs::write(source.join("storages/workspace.json"), registry.to_string())?;
    session(&source, "one", &project, "chat", None)?;
    session(&source, "one", &project, "child", Some("chat"))?;
    session(&source, "two", &other, "unrelated", Some("chat"))?;
    session(&source, "one", &project, "taken", None)?;
    for dir in ["one", "two"] {
        session(&source, dir, &project, "ambiguous", None)?;
    }
    let scan = |existing| {
        Plan::scan(
            source.clone(),
            &target,
            existing,
            BTreeSet::from(["taken".to_owned()]),
        )
    };
    let p = scan(BTreeSet::new())?;
    assert_eq!(p.rows.len(), 3);
    assert_eq!(p.rows[0].name, "示例");
    assert_eq!(p.rows[0].sessions.len(), 1);
    assert_eq!(p.rows[0].sessions[0], "chat");
    assert!(p.rows[1].sessions.is_empty());
    assert!(p.rows[2].missing);
    p.validate(&[0, 1])?;
    for invalid in [vec![], vec![0, 0], vec![2], vec![3]] {
        assert!(p.validate(&invalid).is_err());
    }
    assert_eq!(fs::read_dir(&target)?.count(), 0);
    assert_eq!(p.copy_sessions(&target, &p.rows[0].sessions), (1, 0));
    assert_eq!(logs::scan(&target)?.len(), 2);
    assert!(logs::imported(&target, &p.logs["child"]));
    assert!(!logs::imported(&target, &p.logs["unrelated"]));
    assert_eq!(p.copy_sessions(&target, &p.rows[0].sessions), (0, 0));
    session(&source, "one", &project, "late", Some("chat"))?;
    let retry = Plan::scan(
        source.clone(),
        &target,
        BTreeSet::from([path_key(project.to_str().unwrap())]),
        BTreeSet::from(["chat".into(), "taken".into()]),
    )?;
    assert_eq!(retry.rows[0].sessions, ["chat"]);
    assert_eq!(
        retry.copy_sessions(&target, &retry.rows[0].sessions),
        (0, 0)
    );
    assert!(logs::imported(&target, &retry.logs["late"]));
    let again = scan(BTreeSet::from([path_key(project.to_str().unwrap())]))?;
    assert_eq!(again.rows.len(), 2);
    assert_eq!(again.rows[0].name, "empty");
    assert_eq!(logs::scan(&source)?.len(), 7);
    let svc = DshNshService::new(target, "nsh".into(), 0)?;
    let (workspaces, _) = super::super::workspaces::decode(
        &json!({"items":[{"workspaceId":"w","title":"示例","path":project}]}),
    )?;
    svc.state.lock().unwrap().workspaces = workspaces;
    svc.install_host_inventory(
        svc.children.begin_list(),
        &[
            json!({"sessionId":"chat","cwd":project}),
            json!({"sessionId":"child","cwd":project,"parentSession":"chat","origin":"subagent"}),
        ],
    )?;
    let state = svc.state.lock().unwrap();
    assert_eq!(state.local_sessions.len(), 1);
    assert_eq!(state.local_sessions[0].workspace_id.as_deref(), Some("w"));
    Ok(())
}

#[tokio::test]
async fn native_preview_does_not_authorize_unconfirmed_or_stale_imports() -> Result<()> {
    let temp = tempfile::tempdir()?;
    let target = temp.path().join("target");
    #[cfg(not(unix))]
    let source = temp.path().join("source");
    #[cfg(unix)]
    let source = temp.path().canonicalize()?.join("source");
    fs::create_dir_all(&target)?;
    session(&source, "one", temp.path(), "chat", None)?;
    let svc = DshNshService::new(target.clone(), "nsh".into(), 0)?;
    assert!(
        svc.dispatch("workspaceImport/preview", json!({"source":source}))
            .await
            .is_err()
    );
    assert!(
        svc.workspace_import("preview", json!({"source":target}))
            .await
            .is_err()
    );
    let preview = svc
        .workspace_import("preview", json!({"source":source}))
        .await?;
    assert_eq!(preview["workspaces"][0]["sessionCount"], 1);
    let mut request = json!({"token":preview["token"],"selected":[0]});
    assert!(
        svc.workspace_import("apply", request.clone())
            .await
            .unwrap_err()
            .to_string()
            .contains("confirmation-required")
    );
    svc.workspace_import("preview", json!({"source":source}))
        .await?;
    request["confirmed"] = json!(true);
    assert!(
        svc.workspace_import("apply", request)
            .await
            .unwrap_err()
            .to_string()
            .contains("stale")
    );
    assert!(!target.join("sessions").exists());
    Ok(())
}
