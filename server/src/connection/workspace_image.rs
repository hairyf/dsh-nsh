use super::*;
use anyhow::ensure;

// The client OS may be Android while the workspace uses Windows paths. Send
// only a descendant path; the host resolves it against the session, never a
// caller-supplied working directory.
fn relative(root: &str, path: &str) -> Result<String> {
    let root = root.replace('\\', "/");
    let path = path.replace('\\', "/");
    let prefix = format!("{}/", root.trim_end_matches('/'));
    let windows = prefix.as_bytes().get(1) == Some(&b':');
    let path = if path.starts_with(&prefix)
        || windows
            && path
                .get(..prefix.len())
                .is_some_and(|s| s.eq_ignore_ascii_case(&prefix))
    {
        &path[prefix.len()..]
    } else {
        &path
    };
    ensure!(
        !root.is_empty()
            && !path.is_empty()
            && !path.starts_with('/')
            && !path.contains([':', '\0'])
            && !path
                .split('/')
                .any(|p| p == ".." || (windows && p.trim_end() == "..")),
        "image/outside-workspace"
    );
    Ok(path.to_owned())
}

impl DshConnection {
    pub(crate) async fn workspace_bytes(
        &self,
        sid: &str,
        root: &str,
        host_id: Option<&str>,
        path: &str,
        limit: usize,
        text_limit: usize,
    ) -> Result<(Vec<u8>, u64)> {
        let path = relative(root, path)?;
        // DSH 0.4 uses an absolute WorkspaceLocation for both stat and readBytes.
        let root_path = root.replace('\\', "/");
        let absolute = format!("{}/{path}", root_path.trim_end_matches('/'));
        let mut location = json!({"path":absolute});
        if let Some(host) = host_id {
            location["hostId"] = json!(host);
        }
        let scope = json!({"workspaceFileScopeId":sid, "location":location});
        let stat = tokio::time::timeout(
            Duration::from_secs(10),
            self.rpc_call("workspaceFiles/stat", scope.clone()),
        )
        .await??;
        let total = stat["bytes"].as_u64().context("image/no-size")?;
        let size = if total > limit as u64 {
            text_limit as u64
        } else {
            total
        };
        let actual = stat["absolutePath"].as_str().context("image/no-path")?;
        relative(root, actual)?;
        let id = uuid::Uuid::new_v4().to_string();
        let method = "workspaceFiles/readBytes";
        let mut args = scope;
        args["options"] = if size < total {
            json!({"range":{"offset":0,"length":size}})
        } else {
            json!({})
        };
        let response = self.http.post(format!("{}/api/{method}", self.base_url))
            .header(reqwest::header::COOKIE, &self.cookie)
            .timeout(Duration::from_secs(20))
            .json(&json!({"type":"client-request", "rpcId":id,"method":method,"payload":{"args":args}}))
            .send().await?.error_for_status()?;
        let boundary = multer::parse_boundary(
            response
                .headers()
                .get(reqwest::header::CONTENT_TYPE)
                .context("image/no-content-type")?
                .to_str()?,
        )?;
        let limits = multer::SizeLimit::new()
            .whole_stream(size + 65536)
            .per_field(size.max(32768));
        let mut form = multer::Multipart::with_constraints(
            response.bytes_stream(),
            boundary,
            multer::Constraints::new().size_limit(limits),
        );
        let mut metadata = None;
        let mut data = None;
        while let Some(field) = form.next_field().await? {
            let name = field.name().context("image/missing-field")?.to_owned();
            let bytes = field.bytes().await?;
            if name == "metadata" {
                ensure!(
                    metadata.is_none() && bytes.len() <= 32768,
                    "image/bad-metadata"
                );
                metadata = Some(serde_json::from_slice::<Value>(&bytes)?);
            } else {
                ensure!(
                    data.is_none() && bytes.len() as u64 == size,
                    "image/bad-length"
                );
                data = Some((name, bytes));
            }
        }
        let meta = metadata.context("image/no-metadata")?;
        let (name, bytes) = data.context("image/no-data")?;
        let part = &meta["attachments"][0];
        let value = &meta["result"]["value"];
        ensure!(
            meta["rpcId"] == id
                && meta["result"]["ok"] == true
                && part["part"] == name
                && part["codec"] == "bytes"
                && part["path"] == json!(["data"])
                && value["eof"] == (size == total)
                && value["offset"] == 0,
            "image/bad-response"
        );
        ensure!(
            value["version"] == stat["version"] && value["absolutePath"] == actual,
            "image/changed"
        );
        Ok((bytes.to_vec(), total))
    }
}

#[test]
fn desktop_paths_are_confined_on_any_client_os() {
    assert_eq!(
        relative(r"G:\Projects\dsh-nsh", "G:/Projects/dsh-nsh/.nsh/qa.png").unwrap(),
        ".nsh/qa.png"
    );
    assert_eq!(relative("/repo", "img/a.png").unwrap(), "img/a.png");
    for bad in [
        "../a.png",
        r"x\..\a.png",
        "G:/repo-other/a.png",
        "//server/share/a.png",
        "C:/other/a.png",
        "/other/a.png",
    ] {
        assert!(relative("G:/repo", bad).is_err());
    }
}
