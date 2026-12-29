use super::*;
use axum::{
    Router,
    routing::{get, post},
};
use std::io::{Cursor, Write};
use zip::{ZipWriter, write::SimpleFileOptions};

const MANIFEST: &str = "---\r\nname: nsh-test-review\r\ndescription: >-\r\n  Code\r\n  review\r\nwhen-to-use: before push\r\ndisable-model-invocation: true\r\n---\r\n# Review";

fn archive(entries: &[(&str, &str)]) -> Vec<u8> {
    let mut zip = ZipWriter::new(Cursor::new(Vec::new()));
    for (path, content) in entries {
        zip.start_file(*path, SimpleFileOptions::default()).unwrap();
        zip.write_all(content.as_bytes()).unwrap();
    }
    zip.finish().unwrap().into_inner()
}

#[test]
fn selected_repository_subtree_only_and_no_overwrites() -> Result<()> {
    let bytes = archive(&[
        ("repo-HEAD/skills/nsh-test-review/SKILL.md", MANIFEST),
        (
            "repo-HEAD/skills/nsh-test-review/assets/helper.txt",
            "example",
        ),
        ("repo-HEAD/skills/other/SKILL.md", "unrelated"),
    ]);
    let dir = tempfile::tempdir()?;
    let home = dir.path();
    let package = package::Package::archive(bytes.clone(), Some("nsh-test-review"))?;
    assert_eq!(package.markdown()?, MANIFEST);
    assert!(!home.join("skills").exists());
    let skill = package::install(vec![package], home, None)?.remove(0);
    assert_eq!(skill.entry.description, "Code review");
    assert_eq!(skill.entry.when_to_use.as_deref(), Some("before push"));
    assert!(!skill.entry.model_invocable);
    assert_eq!(
        fs::read_to_string(home.join("skills/nsh-test-review/assets/helper.txt"))?,
        "example"
    );
    assert!(!home.join("skills/other").exists());
    let duplicate = package::Package::archive(bytes, Some("nsh-test-review"))?;
    assert!(package::install(vec![duplicate], home, None).is_err());
    Ok(())
}

#[test]
fn reject_traversal_in_archives_and_manifests() -> Result<()> {
    for bad in [
        "../out",
        "./test",
        "/absolute",
        "C:/escape",
        "sub/../../escape",
        "dir\\file",
        ".git/config",
    ] {
        let bytes = archive(&[("SKILL.md", MANIFEST), (bad, "bad")]);
        assert!(package::Package::archive(bytes, None).is_err(), "{bad}");
    }
    let dir = tempfile::tempdir()?;
    let bad = archive(&[("SKILL.md", "---\nname: ../escaped\n---\ncontent")]);
    let package = package::Package::archive(bad, None)?;
    assert!(package::install(vec![package], dir.path(), None).is_err());
    assert!(!dir.path().join("escaped").exists());
    Ok(())
}

#[test]
fn source_urls_are_bounded_and_saved_per_home() -> Result<()> {
    let dir = tempfile::tempdir()?;
    let other = tempfile::tempdir()?;
    let home = dir.path();
    let source = |url: &str| json!({"provider":"skillhub","url":url,"name":"Work","id":"work","enabled":true});
    for url in [
        "http://example.com",
        "https://127.0.0.1",
        "https://[::1]",
        "https://localhost",
        "https://key@example.com",
        "https://example.com?token=test",
    ] {
        assert!(market::save(home, json!([source(url)])).is_err());
    }
    let mut sources = json!([source("https://skills.example.com/root/")]);
    market::save(home, sources.clone())?;
    let id = "work:skillhub:https://skills.example.com/root#team--review";
    assert_eq!(
        market::resolve(&market::sources(home)?, id)?.0.as_str(),
        "https://skills.example.com/root/api/v1/skills/team/review/download"
    );
    assert!(market::resolve(&market::sources(other.path())?, id).is_err());
    sources[0]["enabled"] = json!(false);
    market::save(home, sources)?;
    assert!(market::resolve(&market::sources(home)?, id).is_err());
    Ok(())
}

async fn connect_test_host(svc: &DshNshService) -> Result<tokio::task::JoinHandle<()>> {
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
        .route(
            "/api/skills/list",
            post(|axum::Json(body): axum::Json<Value>| async move {
                axum::Json(json!({
                    "rpcId": body["rpcId"],
                    "result": {"ok": true, "value": {"skills": [{"name":"host-test"}]}}
                }))
            }),
        );
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await?;
    let addr = listener.local_addr()?;
    let handle = tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
    let conn =
        crate::connection::DshConnection::connect(&format!("http://{addr}"), "test", true).await?;
    *svc.connection.write().await = Some(conn);
    Ok(handle)
}

#[tokio::test]
#[ignore = "requires public skills.sh and GitHub connectivity"]
async fn preview_market_skill_without_installing() -> Result<()> {
    let dir = tempfile::tempdir()?;
    let svc = DshNshService::new(dir.path().into(), "nsh".into(), 4820)?;
    let handle = connect_test_host(&svc).await?;
    let rows = svc
        .dispatch("skills/market", json!({"query":"design-mobile-apps"}))
        .await?;
    let row = rows
        .as_array()
        .unwrap()
        .iter()
        .find(|row| row["source"] == "designed-by-ai/skills" && row["name"] == "design-mobile-apps")
        .context("missing design-mobile-apps result")?;
    let detail = svc
        .dispatch("skills/marketDetail", json!({"id":row["id"]}))
        .await?;
    let content = detail["content"].as_str().context("missing markdown")?;
    assert!(content.contains("name: design-mobile-apps"));
    assert!(content.len() > 1000);
    assert!(!dir.path().join("skills").exists());
    handle.abort();
    Ok(())
}

#[tokio::test]
async fn native_rpc_import_list_detail_toggle_remove_and_disconnection() -> Result<()> {
    let dir = tempfile::tempdir()?;
    let home = dir.path();
    let svc = DshNshService::new(home.into(), "nsh".into(), 4820)?;
    let source = home.join("external");
    fs::create_dir(&source)?;
    fs::write(source.join("SKILL.md"), MANIFEST)?;
    assert!(
        svc.dispatch("skills/import", json!({"path":source}))
            .await
            .is_err()
    );
    let handle = connect_test_host(&svc).await?;
    let invalid = svc
        .dispatch("skills/marketDetail", json!({"id":"stale"}))
        .await
        .unwrap_err();
    assert_eq!(invalid.to_string(), "skills/market-changed");
    let no_system = svc.dispatch("skills/inventory", json!({})).await?;
    assert_eq!(no_system["systemError"], "skills/system-unavailable");
    let session = svc
        .dispatch("skills/inventory", json!({"sessionId":"test"}))
        .await?;
    assert!(session["systemError"].is_null());
    assert!(
        session["items"]
            .as_array()
            .unwrap()
            .iter()
            .any(|s| s["name"] == "host-test")
    );
    assert!(
        svc.dispatch("skills/importRepository", json!({"url":"http://localhost"}))
            .await
            .is_err()
    );
    let installed = svc
        .dispatch("skills/import", json!({"path":source}))
        .await?;
    let name = "nsh-test-review";
    assert_eq!(installed["name"], name);
    // An empty draft has neither a session nor a preset. Its initial selection
    // must still populate the slash menu, even without any workspaces.
    let catalog = tokio::time::timeout(Duration::from_secs(5), async {
        loop {
            let catalog = svc.dispatch("catalog/read", json!({})).await.unwrap();
            if catalog["pending"] == false {
                break catalog;
            }
            tokio::time::sleep(Duration::from_millis(20)).await;
        }
    })
    .await?;
    assert!(
        catalog["skills"]
            .as_array()
            .unwrap()
            .iter()
            .any(|row| row["name"] == name)
    );
    let rows = svc
        .dispatch("skills/list", json!({"sessionId":"example"}))
        .await?;
    let rows = rows.as_array().unwrap();
    assert!(
        rows.iter()
            .any(|s| s["name"] == name && s["manageable"] == true)
    );
    assert!(
        rows.iter()
            .any(|s| s["name"] == "host-test" && s["manageable"] == false)
    );
    let detail = svc.dispatch("skills/detail", json!({"name":name})).await?;
    assert_eq!(detail["content"], MANIFEST);
    for enabled in [false, false, true] {
        let row = svc
            .dispatch("skills/toggle", json!({"name":name,"enabled":enabled}))
            .await?;
        assert_eq!(row["enabled"], enabled);
        assert_eq!(
            scan_local_skills(None, home, None)
                .iter()
                .any(|s| s.name == name),
            enabled
        );
    }
    assert!(
        svc.dispatch("skills/remove", json!({"name":"../external"}))
            .await
            .is_err()
    );
    svc.dispatch("skills/remove", json!({"name":name})).await?;
    assert!(!home.join("skills").join(name).exists());
    assert!(source.join("SKILL.md").is_file());
    handle.abort();
    Ok(())
}

#[tokio::test]
async fn project_skills_only_from_registered_local_workspaces() -> Result<()> {
    let dir = tempfile::tempdir()?;
    let svc = DshNshService::new(dir.path().into(), "nsh".into(), 4820)?;
    let cwd = dir.path().to_str().unwrap();
    let root = dir.path().join(".agents/skills/nsh-test-review");
    fs::create_dir_all(&root)?;
    fs::write(root.join("SKILL.md"), MANIFEST)?;
    assert_eq!(svc.skill_workspace(None, Some(cwd)), None);
    let mut state = svc.state.lock().unwrap();
    state.workspaces.push(serde_json::from_value(
        json!({"name":"local","id":"workspace","path":cwd,"order":0}),
    )?);
    drop(state);
    let path = svc.skill_workspace(None, Some(cwd));
    assert_eq!(path.as_deref(), Some(cwd));
    let rows = inventory(path.as_deref(), dir.path());
    assert!(
        rows.iter()
            .any(|s| s.source == "project" && !s.manageable && s.entry.name == "nsh-test-review")
    );
    svc.state.lock().unwrap().workspaces[0].exec_host_id = Some("remote".into());
    assert_eq!(svc.skill_workspace(None, Some(cwd)), None);
    Ok(())
}

#[tokio::test]
#[ignore = "requires public skills.sh, GitHub and an empty DSH_AGENTS_HOME"]
async fn public_market_installs_find_skills_in_temporary_home() -> Result<()> {
    let dir = tempfile::tempdir()?;
    let sources = market::sources(dir.path())?;
    let result = market::search(&sources, "find-skills").await?;
    let found = result
        .as_array()
        .unwrap()
        .iter()
        .find(|row| row["source"] == "vercel-labs/skills" && row["name"] == "find-skills")
        .context("missing result")?;
    let package = market::download(&sources, found["id"].as_str().unwrap()).await?;
    assert_eq!(
        package::install(vec![package], dir.path(), None)?[0]
            .entry
            .name,
        "find-skills"
    );
    assert!(dir.path().join("skills/find-skills/SKILL.md").is_file());
    Ok(())
}

#[test]
fn multi_skill_repository_import_is_scoped_and_all_or_nothing() -> Result<()> {
    let second = "---\nname: nsh-test-write\ndescription: write\n---\n# Write";
    let bytes = archive(&[
        ("repo-main/group/review/SKILL.md", MANIFEST),
        ("repo-main/group/review/write/SKILL.md", second),
        ("repo-main/group/review/write/example.txt", "ok"),
        ("repo-main/group-other/invalid/SKILL.md", "ignored"),
    ]);
    let dir = tempfile::tempdir()?;
    let home = dir.path();
    let root = home.join("skills");
    fs::create_dir_all(root.join("nsh-test-write"))?;
    fs::write(root.join("nsh-test-write/keep.txt"), "existing")?;
    let packages = repository::unpack(bytes.clone(), "group/", None)?;
    assert!(package::install(packages, home, None).is_err());
    assert!(!root.join("nsh-test-review").exists());
    assert_eq!(
        fs::read_to_string(root.join("nsh-test-write/keep.txt"))?,
        "existing"
    );
    let target = tempfile::tempdir()?;
    let packages = repository::unpack(bytes.clone(), "group/", None)?;
    assert_eq!(package::install(packages, target.path(), None)?.len(), 2);
    assert_eq!(
        fs::read_to_string(target.path().join("skills/nsh-test-write/example.txt"))?,
        "ok"
    );
    assert!(!target.path().join("skills/nsh-test-review/write").exists());
    let invalid = tempfile::tempdir()?;
    assert!(package::install(repository::unpack(bytes, "", None)?, invalid.path(), None).is_err());
    assert!(!invalid.path().join("skills/nsh-test-review").exists());
    Ok(())
}

#[test]
fn failed_publication_restores_earlier_directories() -> Result<()> {
    let dir = tempfile::tempdir()?;
    let first = dir.path().join("first");
    let target = dir.path().join("published");
    fs::create_dir(&first)?;
    let moves = [
        (first.clone(), target.clone()),
        (dir.path().join("missing"), dir.path().join("other")),
    ];
    assert!(package::publish(&moves).is_err());
    assert!(first.is_dir());
    assert!(!target.exists());
    Ok(())
}

#[tokio::test]
#[ignore = "requires GitHub and an empty DSH_AGENTS_HOME"]
async fn public_repository_import_with_subdirectory() -> Result<()> {
    let dir = tempfile::tempdir()?;
    let packages = repository::download(
        "https://github.com/vercel-labs/skills/tree/main/skills/find-skills",
        None,
    )
    .await?;
    let skills = package::install(packages, dir.path(), None)?;
    assert_eq!(skills.len(), 1);
    assert_eq!(skills[0].entry.name, "find-skills");
    let saved = inventory(None, dir.path())
        .into_iter()
        .find(|item| item.entry.name == "find-skills")
        .unwrap();
    assert_eq!(
        saved.repository.as_deref(),
        Some("https://github.com/vercel-labs/skills/tree/main/skills/find-skills")
    );
    Ok(())
}

#[tokio::test]
#[ignore = "requires public skills.sh connectivity"]
async fn default_market_has_expandable_results() -> Result<()> {
    let home = tempfile::tempdir()?;
    let sources = market::sources(home.path())?;
    let mut args = json!({"query":""});
    let mut names = HashSet::new();
    for page in 1..=3 {
        let response = market::page(&sources, &args).await?;
        assert_eq!(response["errors"], json!({}));
        let rows = response["items"].as_array().unwrap();
        for row in rows {
            assert!(names.insert(row["name"].as_str().unwrap().to_lowercase()));
        }
        println!(
            "default market page {page}: {} new, {} total",
            rows.len(),
            names.len()
        );
        assert_eq!(rows.len(), 8);
        let cursor = response["next"]["skills-sh"]
            .as_str()
            .context("missing cursor")?;
        args = json!({"query":"","sourceId":"skills-sh","cursor":cursor});
    }
    Ok(())
}

#[tokio::test]
async fn market_rejects_stale_cursor_without_querying_other_sources() -> Result<()> {
    let home = tempfile::tempdir()?;
    let sources = market::sources(home.path())?;
    let invalid = market::page(
        &sources,
        &json!({"query":"design","sourceId":"skills-sh","cursor":"stale"}),
    )
    .await?;
    assert_eq!(
        invalid["errors"]["skills-sh"]["error"],
        "skills/market-changed"
    );
    assert!(
        market::page(&sources, &json!({"query":"","sourceId":"unknown"}))
            .await
            .is_err()
    );
    Ok(())
}

#[test]
fn shared_scope_preserves_original_and_project_precedence() -> Result<()> {
    let dir = tempfile::tempdir()?;
    let home = dir.path();
    let root = home.join(".agents/skills");
    let folder = root.join("nsh-test-review");
    fs::create_dir_all(&folder)?;
    fs::write(folder.join("SKILL.md"), MANIFEST)?;
    let load = || scan(None, home, Some(root.clone()), &[]).remove(0);
    let mut row = load();
    assert!(row.toggleable && !row.manageable && row.enabled);
    shared::toggle(home, &mut row, false)?;
    assert!(!load().enabled);
    let disabled = fs::read_dir(home.join("skills"))?.next().unwrap()?.path();
    let declaration = parse(&read_markdown(&disabled)?, "", &disabled, "user", true)?;
    assert!(!declaration.invocable && !declaration.entry.model_invocable);
    assert_eq!(fs::read_to_string(folder.join("SKILL.md"))?, MANIFEST);
    let project = scan(home.to_str(), home, Some(root.clone()), &[]).remove(0);
    assert!(project.enabled && project.source == "project");
    shared::toggle(home, &mut row, true)?;
    assert!(load().enabled);
    assert_eq!(fs::read_to_string(folder.join("SKILL.md"))?, MANIFEST);
    Ok(())
}

#[test]
fn repository_removal_requires_exact_preview_including_disabled_skills() -> Result<()> {
    let dir = tempfile::tempdir()?;
    let home = dir.path();
    let url = "https://github.com/acme/review";
    let other = "https://github.com/acme/tools";
    let mut packages = Vec::new();
    for (name, repo) in [
        ("nsh-test-a", "https://github.com/ACME/Review.git"),
        (
            "nsh-test-b",
            "https://github.com/Acme/REVIEW/tree/main/group",
        ),
        ("nsh-test-c", other),
    ] {
        let contents = MANIFEST.replace("nsh-test-review", name);
        let mut package = package::Package::archive(archive(&[("SKILL.md", &contents)]), None)?;
        package.repository = Some(repo.into());
        packages.push(package);
    }
    package::install(packages, home, None)?;
    let disabled = package::change(home, "nsh-test-b", None, Some(false))?.unwrap();
    assert_eq!(
        disabled.repository.as_deref(),
        Some("https://github.com/Acme/REVIEW/tree/main/group")
    );
    assert!(package::change(home, "nsh-test-c", disabled.entry.path.as_deref(), None).is_err());
    assert!(repository::remove(home, url, vec!["nsh-test-a".into()]).is_err());
    assert!(home.join("skills/nsh-test-a").is_dir());
    repository::remove(home, url, vec!["nsh-test-a".into(), "nsh-test-b".into()])?;
    assert!(!home.join("skills/nsh-test-a").exists());
    assert!(!home.join("skills-disabled/nsh-test-b").exists());
    assert!(home.join("skills/nsh-test-c").is_dir());
    Ok(())
}

#[test]
fn runtime_inventory_uses_active_install_and_ignores_unrelated_providers() -> Result<()> {
    let dir = tempfile::tempdir()?;
    let home = dir.path();
    let packages = home.join("node_modules/@deepseek-ai");
    let active = packages.join("dsh/lib/bin.js");
    for (root, name) in [
        ("dsh-agent-preset/skills", "dsh-doc"),
        ("dsh-skill-office/assets", "office"),
        ("dsh-inspector/assets", "private-test"),
    ] {
        let path = packages.join(root).join(name);
        fs::create_dir_all(&path)?;
        fs::write(
            path.join("SKILL.md"),
            MANIFEST.replace("nsh-test-review", name),
        )?;
    }
    let rows = scan(None, home, None, &system::roots(active.to_str()));
    assert_eq!(rows.len(), 2);
    assert!(
        rows.iter()
            .all(|s| s.source == "host" && !s.toggleable && !s.manageable && s.readable)
    );
    Ok(())
}

#[tokio::test]
async fn import_progress_is_per_request_and_independent_of_device_lock() -> Result<()> {
    let dir = tempfile::tempdir()?;
    let svc = DshNshService::new(dir.path().into(), "nsh".into(), 4820)?;
    let _guard = svc.lifecycle.lock().await;
    let first = svc.skill_imports.start("first")?;
    let second = svc.skill_imports.start("second")?;
    assert!(svc.skill_imports.start("first").is_err());
    first.progress.set("downloading", 900, None);
    second.progress.set("extracting", 10, Some(100));
    let status = tokio::time::timeout(
        Duration::from_secs(1),
        svc.dispatch("skills/importProgress", json!({"requestId":"first"})),
    )
    .await??;
    assert_eq!(status, json!({"stage":"downloading","completed":900}));
    assert_eq!(svc.skill_imports.read("second")?["total"], 100);
    drop(second);
    assert_eq!(svc.skill_imports.read("second")?["stage"], "failed");
    first.progress.set("done", 1, Some(1));
    drop(first);
    assert_eq!(svc.skill_imports.read("first")?["stage"], "done");
    Ok(())
}

#[tokio::test]
#[ignore = "requires GitHub and an empty DSH_AGENTS_HOME"]
async fn public_repository_progress_and_removal() -> Result<()> {
    let dir = tempfile::tempdir()?;
    let svc = DshNshService::new(dir.path().into(), "nsh".into(), 4820)?;
    let handle = connect_test_host(&svc).await?;
    let url = "https://github.com/backnotprop/pstack";
    let request = svc.dispatch(
        "skills/importRepository",
        json!({"url":url,"requestId":"pstack"}),
    );
    tokio::pin!(request);
    let mut last = Value::Null;
    let result = loop {
        tokio::select! {
            result = &mut request => break result?,
            _=tokio::time::sleep(Duration::from_millis(150))=>{
                let status=svc.dispatch("skills/importProgress",json!({"requestId":"pstack"})).await?;
                if status["stage"]!=last["stage"] {println!("import progress: {status}");}
                last=status;
            }
        }
    };
    let items = result.as_array().unwrap();
    let names: Vec<_> = items
        .iter()
        .map(|item| item["name"].as_str().unwrap())
        .collect();
    let done = svc.skill_imports.read("pstack")?;
    println!("pstack: {done}");
    assert_eq!(
        done,
        json!({"stage":"done","completed":names.len(),"total":names.len()})
    );
    assert!(!names.is_empty());
    assert!(items.iter().all(|item| item["repository"] == url));
    svc.dispatch("skills/removeRepository", json!({"url":url,"names":names}))
        .await?;
    assert_eq!(fs::read_dir(dir.path().join("skills"))?.count(), 0);
    handle.abort();
    Ok(())
}
