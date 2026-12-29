use super::*;
use crate::{
    migrate::project_dir,
    service::{clipboard_images::open_drop, image_viewer},
};
use anyhow::ensure;

pub(in crate::service) const ARCHIVE_API: &str = "/api/nsh-archive";

impl DshNshService {
    pub(in crate::service) fn local_archive_host(&self, conn: &DshConnection) -> bool {
        let status = self.runtime.status();
        self.active_gateway.lock().unwrap().is_none()
            && status.connected
            && status.dsh_pid.is_some()
            && status
                .dsh_url
                .is_some_and(|url| url.trim_end_matches('/') == conn.base_url)
    }

    // DSH session/list only supplies updatedAt. Request creation dates on demand.
    pub(in crate::service) async fn archive_dates(
        &self,
        conn: &DshConnection,
        list: &mut [SessionSummary],
    ) {
        if !list.iter().any(|s| s.archived && s.backend == "dsh") || !self.local_archive_host(conn)
        {
            return;
        }
        let Ok(mut reply) = conn
            .http_request("GET", &format!("{ARCHIVE_API}/metadata"), None)
            .await
        else {
            return;
        };
        let Ok(created) = serde_json::from_value::<Vec<(String, u64)>>(reply["created"].take())
        else {
            return;
        };
        let dates: BTreeMap<_, _> = created.into_iter().collect();
        for session in list
            .iter_mut()
            .filter(|row| row.archived && row.backend == "dsh")
        {
            if let Some(date) = dates.get(&session.id) {
                session.created_at = *date;
            }
        }
    }

    pub(in crate::service) async fn open_archive_directory(
        &self,
        conn: &DshConnection,
        session: &SessionSummary,
    ) -> Result<Value> {
        ensure!(
            self.local_archive_host(conn) && session.archived && session.backend == "dsh",
            "session/archive-local-only"
        );
        let path = archive_path(&self.dsh_home, session.cwd.as_deref(), &session.id)?;
        tokio::task::spawn_blocking(move || {
            ensure!(
                open_drop(&path).is_some_and(|file| file.metadata().is_ok_and(|m| m.is_dir())),
                "session/archive-missing"
            );
            image_viewer::launch(&path)
        })
        .await??;
        Ok(Value::Bool(true))
    }
}

fn archive_path(home: &Path, cwd: Option<&str>, id: &str) -> Result<PathBuf> {
    ensure!(
        !id.is_empty()
            && id
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_'),
        "session/archive-id"
    );
    Ok(home
        .join("sessions")
        .join(project_dir(cwd.unwrap_or_default()))
        .join(id))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn archive_directory_is_derived_from_an_indexed_session_only() {
        let home = Path::new("test");
        assert_eq!(
            archive_path(home, Some("/project"), "session_1").unwrap(),
            home.join("sessions/--project--/session_1")
        );
        for id in ["", "..", ".", "../file", "/absolute", r"c:\file", "x:y"] {
            assert!(archive_path(home, None, id).is_err());
        }
    }
}
