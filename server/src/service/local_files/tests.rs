use super::*;
use crate::service::{
    host_tests::{attach, service},
    workspaces,
};
use std::fs;

fn workspace() -> io::Result<tempfile::TempDir> {
    // macOS commonly exposes its temporary folder through /var -> /private/var.
    #[cfg(unix)]
    let base = std::env::temp_dir().canonicalize()?;
    #[cfg(not(unix))]
    let base = std::env::temp_dir();
    tempfile::tempdir_in(base)
}

#[test]
fn project_creation_rejects_traversal_and_existing_projects() -> Result<()> {
    let home = workspace()?;
    assert!(create_project(home.path(), "../escape").is_err());
    let project = create_project(home.path(), "demo")?;
    assert_eq!(project, home.path().join("DSH/Projects/demo"));
    assert!(project.is_dir());
    assert!(create_project(home.path(), "demo").is_err());
    assert!(create_project(home.path(), "second")?.is_dir());
    Ok(())
}

#[test]
fn imports_mixed_items_without_overwriting_and_skips_recursive_sources() -> Result<()> {
    let root = workspace()?;
    let dest = root.path().join("docs");
    fs::create_dir(&dest)?;
    let source = root.path().join("测试 dir");
    fs::create_dir_all(source.join("child/empty"))?;
    fs::write(source.join("child/text.txt"), "123")?;
    let file = root.path().join("img.jpg");
    fs::write(&file, "new")?;
    fs::write(dest.join("img.jpg"), "keep")?;
    let folder = Directory::new(root.path())?;
    let reply =
        folder.import(json!({"directory":"docs", "paths":[file,source,root.path(),"missing"]}))?;
    assert_eq!(reply["successCount"], 2);
    assert_eq!(
        reply["copies"],
        json!(["docs/img (1).jpg", "docs/测试 dir"])
    );
    assert_eq!(reply["failedFiles"][0]["error"], "files/self-copy");
    assert_eq!(reply["failedFiles"][1]["error"], INVALID);
    assert_eq!(fs::read_to_string(dest.join("img.jpg"))?, "keep");
    assert_eq!(fs::read_to_string(dest.join("img (1).jpg"))?, "new");
    assert_eq!(
        fs::read_to_string(dest.join("测试 dir/child/text.txt"))?,
        "123"
    );
    assert!(dest.join("测试 dir/child/empty").is_dir());
    assert_eq!(fs::read_dir(dest)?.count(), 3);
    Ok(())
}

#[test]
fn concurrent_imports_publish_separate_complete_files() -> Result<()> {
    let root = workspace()?;
    let source = root.path().join("example.txt");
    fs::write(&source, "contents")?;
    let target = Directory::new(root.path())?;
    let mut names = std::thread::scope(|scope| -> Result<_> {
        let first = scope.spawn(|| target.copy(&source));
        let second = scope.spawn(|| target.copy(&source));
        Ok([first.join().unwrap()?, second.join().unwrap()?])
    })?;
    names.sort();
    assert_eq!(names, ["example (1).txt", "example (2).txt"]);
    for name in names {
        assert_eq!(fs::read_to_string(root.path().join(name))?, "contents");
    }
    assert_eq!(fs::read_dir(root.path())?.count(), 3);
    Ok(())
}

#[cfg(any(unix, windows))]
#[test]
fn directory_links_are_not_targets_or_recursively_imported() -> Result<()> {
    let root = workspace()?;
    let external = workspace()?;
    let folder = Directory::new(root.path())?;
    let source = root.path().join("source");
    fs::create_dir(&source)?;
    fs::write(external.path().join("outside"), "keep")?;
    #[cfg(unix)]
    std::os::unix::fs::symlink(external.path(), source.join("link"))?;
    #[cfg(windows)]
    if let Err(error) = std::os::windows::fs::symlink_dir(external.path(), source.join("link")) {
        // Creating symlinks requires developer mode or an elevated account.
        if error.raw_os_error() == Some(1314) {
            return Ok(());
        }
        return Err(error.into());
    }
    assert!(
        folder
            .manage(json!({"action":"delete","path":"source/link/outside"}))
            .is_err()
    );
    assert!(
        folder
            .import(json!({"directory":"source/link","paths":[source]}))
            .is_err()
    );
    assert!(folder.copy(&source.join("link")).is_err());
    let copy = folder.copy(&source)?;
    assert_eq!(fs::read_dir(root.path().join(copy))?.count(), 0);
    assert_eq!(fs::read_to_string(external.path().join("outside"))?, "keep");
    Ok(())
}

#[test]
fn workspace_edits_remain_under_root_and_preserve_conflicting_files() -> Result<()> {
    let root = workspace()?;
    let folder = Directory::new(root.path())?;
    let manage = |action: &str, path: &str, name: &str| {
        folder.manage(json!({"action":action,"path":path,"name":name,"directory":""}))
    };
    manage("createDirectory", "", "src")?;
    manage("createFile", "src", "a")?;
    fs::write(root.path().join("src/a"), "contents")?;
    manage("createFile", "src", "b")?;
    assert!(manage("rename", "src/b", "a").is_err());
    assert!(manage("createFile", "src", "a").is_err());
    assert_eq!(manage("rename", "src/a", "中文")?["path"], "src/中文");
    assert_eq!(manage("copy", "src", "")?["path"], "src (1)");
    assert_eq!(manage("delete", "src", "")?["path"], "src");
    assert!(!root.path().join("src").exists());
    assert_eq!(
        fs::read_to_string(root.path().join("src (1)/中文"))?,
        "contents"
    );
    for path in [
        "",
        "..",
        "src (1)/..",
        "./",
        "/",
        "C:/outside",
        "..\\outside",
    ] {
        assert!(manage("delete", path, "").is_err());
        assert!(manage("createFile", "", path).is_err());
    }
    Ok(())
}

#[tokio::test]
async fn native_dispatch_requires_connected_local_workspace_and_persists_preference() -> Result<()>
{
    let (_dir, svc) = service();
    let root = workspace()?;
    let params = json!({"cwd":root.path(),"action":"createFile","path":"","name":"new.txt"});
    let create = || svc.dispatch("files/manage", params.clone());
    assert!(create().await.is_err());
    let handle = attach(&svc, axum::Router::new()).await;
    svc.runtime.set_connected(true);
    assert!(create().await.is_err());
    let (rows, _) = workspaces::decode(
        &json!({"items":[{"workspaceId":"w","title":"test","path":root.path(),"execHostId":"remote"}]}),
    )?;
    svc.state.lock().unwrap().workspaces = rows;
    assert!(create().await.is_err());
    svc.state.lock().unwrap().workspaces[0].exec_host_id = None;
    create().await?;
    let link = json!({"cwd":root.path(),"path":"new.txt","preference":"auto"});
    assert_eq!(
        svc.dispatch("files/open", link.clone()).await?["action"],
        "inline_preview"
    );
    let mut stale = link;
    stale["sessionId"] = json!("unknown");
    assert!(svc.dispatch("files/open", stale).await.is_err());
    assert_eq!(
        svc.dispatch("settings/get", json!({})).await?["fileLinkOpenBehavior"],
        "auto"
    );
    svc.dispatch(
        "settings/update",
        json!({"fileLinkOpenBehavior":"inline_preview"}),
    )
    .await?;
    assert_eq!(
        svc.dispatch("settings/reload", json!({})).await?["fileLinkOpenBehavior"],
        "inline_preview"
    );
    handle.abort();
    Ok(())
}
