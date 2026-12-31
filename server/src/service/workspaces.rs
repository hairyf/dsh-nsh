use super::*;
use std::collections::BTreeMap;

pub(super) fn unique_path(rows: &[WorkspaceRecord], cwd: &str) -> Option<String> {
    let mut matches = rows.iter().filter(|w| w.path == cwd);
    let first = matches.next()?;
    matches.next().is_none().then(|| first.id.clone())
}

pub(super) fn decode(value: &Value) -> Result<(Vec<WorkspaceRecord>, BTreeMap<String, String>)> {
    let mut rows = Vec::new();
    let mut membership = BTreeMap::new();
    for item in value["items"]
        .as_array()
        .ok_or_else(|| anyhow!("workspace/follow missing items"))?
    {
        let id = require_str(item, "workspaceId")?;
        for sid in item["sessionIds"]
            .as_array()
            .into_iter()
            .flatten()
            .filter_map(Value::as_str)
        {
            membership.insert(sid.to_owned(), id.clone());
        }
        let environment_id = item["defaultEnvironmentId"].as_str().map(str::to_owned);
        let directories = value["environments"]
            .as_array()
            .into_iter()
            .flatten()
            .find(|env| {
                env["environmentId"]
                    .as_str()
                    .is_some_and(|id| Some(id) == environment_id.as_deref())
            })
            .and_then(|env| env["resources"].as_array())
            .and_then(|resources| {
                resources
                    .iter()
                    .map(|resource| {
                        if resource["kind"] != "dir" {
                            return None;
                        }
                        resource["path"].as_str().map(str::to_owned)
                    })
                    .collect::<Option<Vec<_>>>()
            })
            .unwrap_or_default();
        rows.push(WorkspaceRecord {
            environment_id,
            directories,
            id,
            name: require_str(item, "title")?,
            path: require_str(item, "path")?,
            exec_host_id: item["execHostId"].as_str().map(str::to_owned),
            git_branch: None,
            order: rows.len() as i32,
        });
    }
    Ok((rows, membership))
}

impl DshNshService {
    pub(super) async fn workspace_command(&self, action: &str, params: Value) -> Result<Value> {
        let conn = self.host_connection().await?;
        if action == "workspaces/list" {
            let _slot = conn.background_read().await;
            let baseline = search::read_workspaces(&conn).await;
            let _lease = self
                .current_connection(&conn)
                .await
                .map_err(|_| anyhow!("workspace/connection-retired"))?;
            let _registry = self.search.registry.lock().await;
            let mut state = self.state.lock().unwrap();
            self.apply_workspaces(&mut state, &baseline?)?;
            return Ok(serde_json::to_value(&state.workspaces)?);
        }
        // Never pin the old host while queued behind a transcript. Reacquire
        // its lease before the registry lock, and hold it through publication.
        let lease = self.connection.read().await;
        anyhow::ensure!(
            lease
                .as_ref()
                .is_some_and(|current| current.same_host(&conn)),
            "workspace/connection-retired"
        );
        let _guard = self.search.registry.lock().await;
        let mut created = None;
        match action {
            "workspaces/create" => {
                let path = require_str(&params, "path")?;
                let reply = conn
                    .rpc_call("workspace/create", json!({"request":{"path":path}}))
                    .await?;
                let id = require_str(&reply["workspace"], "workspaceId")?;
                if reply["created"] == true
                    && let Some(title) = params["name"]
                        .as_str()
                        .map(str::trim)
                        .filter(|s| !s.is_empty() && reply["workspace"]["title"] != *s)
                {
                    conn.rpc_call(
                        "workspace/rename",
                        json!({"request":{"workspaceId":id,"title":title}}),
                    )
                    .await?;
                }
                created = Some(id);
            }
            "workspaces/delete" => {
                let id = require_str(&params, "id")?;
                let result = conn
                    .rpc_call("workspace/delete", json!({"request":{"workspaceId":id}}))
                    .await?;
                anyhow::ensure!(
                    result["deleted"] == true,
                    "workspace/delete missing receipt"
                );
            }
            _ => bail!("unknown workspace command"),
        }
        self.refresh_workspaces(&conn).await?;
        let st = self.state.lock().unwrap();
        if let Some(id) = created {
            return Ok(serde_json::to_value(
                st.workspaces
                    .iter()
                    .find(|w| w.id == id)
                    .ok_or_else(|| anyhow!("workspace/create missing from baseline"))?,
            )?);
        }
        if action == "workspaces/delete" {
            return Ok(json!({"ok":true}));
        }
        Ok(serde_json::to_value(&st.workspaces)?)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[tokio::test]
    async fn queued_gateway_read_cannot_publish_after_switching_computers() {
        let (_dir, svc) = host_tests::service();
        let first = host_tests::attach(&svc, axum::Router::new()).await;
        svc.connection.write().await.as_mut().unwrap().use_gateway();
        let queued = svc.workspace_command("workspaces/list", json!({}));
        tokio::pin!(queued);
        tokio::select! {
            biased;
            _ = &mut queued => panic!("gateway read bypassed initial inventory delay"),
            _ = tokio::task::yield_now() => (),
        }
        let second = host_tests::attach(&svc, axum::Router::new()).await;
        assert_eq!(
            queued.await.unwrap_err().to_string(),
            "workspace/connection-retired"
        );
        first.abort();
        second.abort();
    }

    #[test]
    fn host_order_and_membership_override_ambiguous_paths() {
        let (rows,ids)=decode(&json!({"items":[{"workspaceId":"b","title":"default-workspace","path":"/same"},{"workspaceId":"a","title":"Second","path":"/same","sessionIds":["s"]}]})).unwrap();
        assert_eq!(rows[0].id, "b");
        assert_eq!(rows[1].order, 1);
        assert_eq!(ids["s"], "a");
        assert_eq!(unique_path(&rows, "/same"), None);
        assert_eq!(unique_path(&rows[..1], "/same").as_deref(), Some("b"));
    }
    #[test]
    fn directories_follow_the_owned_environment_in_host_order() {
        let (rows, _) = decode(&json!({
            "items":[{"workspaceId":"w","title":"Project","path":"/a","defaultEnvironmentId":"e"}],
            "environments":[{"environmentId":"e","resources":[{"kind":"dir","path":"/a"},{"kind":"dir","path":"/b"}]}]
        })).unwrap();
        assert_eq!(rows[0].directories, ["/a", "/b"]);
        assert_eq!(rows[0].environment_id.as_deref(), Some("e"));
    }

    #[test]
    fn empty_registry_is_not_a_missing_registry() {
        assert!(decode(&json!({"items":[]})).unwrap().0.is_empty());
        assert!(decode(&json!({})).is_err());
    }
}
