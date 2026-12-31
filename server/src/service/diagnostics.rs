use super::*;
use anyhow::Context;
use base64::{Engine, engine::general_purpose::STANDARD};

impl DshNshService {
    // The controller owns these files even while its engine is a paired
    // computer. All paths originate here, never from the selected workspace.
    pub(super) async fn logging_action(&self, action: &str, params: Value) -> Result<Value> {
        let logs = self.runtime.logs.clone();
        match action {
            "runtime/loggingInfo" | "runtime/loggingUpdate" => {
                if action == "runtime/loggingUpdate" {
                    logs.update(params)?;
                }
                logs.info(self.store.recovery())
            }
            "runtime/loggingOpen" => {
                tokio::task::spawn_blocking(move || image_viewer::launch(&logs.dir)).await??;
                Ok(Value::Bool(true))
            }
            "runtime/loggingRead" => Ok(Value::String(logs.read(&require_str(&params, "name")?)?)),
            "runtime/loggingExport" => {
                let sensitive = params["includeSensitive"]
                    .as_bool()
                    .context("logging/confirm-again")?;
                let home = self.dsh_home.clone();
                let runtime = self.runtime_status();
                tokio::task::spawn_blocking(move || {
                    let doctor = run_doctor(&home, &runtime.profile);
                    // Whitelist fields here. Raw launch errors, URLs and settings
                    // may contain secrets, even on a machine with no active DSH.
                    let checks: Vec<_> = doctor.checks.iter().map(|check| json!({"id":check.id,"ok":check.ok})).collect();
                    let metadata = json!({
                        "exportedAt":now_ms(),"appVersion":crate::VERSION,
                        "os":doctor.platform,"arch":doctor.arch,"checks":checks,
                        "includeSensitive":sensitive,"phase":runtime.phase,"connected":runtime.connected,
                    });
                    let path = logs.export(sensitive, metadata)?;
                    let mut response = json!({"path":path});
                    if params["download"] == true {
                        response["base64"] = Value::String(STANDARD.encode(std::fs::read(&path)?));
                    } else if params["reveal"] == true {
                        response["revealed"] = Value::Bool(local_files::reveal(&path).is_ok());
                    }
                    Ok(response)
                }).await?
            }
            _ => bail!("logging/unsupported"),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Read;

    #[tokio::test]
    async fn logging_levels_confirmation_and_privacy_survive_reopen() -> Result<()> {
        let temp = tempfile::tempdir()?;
        let start = || DshNshService::new(temp.path().into(), "nsh".into(), 0);
        let svc = start()?;
        let logs = &svc.runtime.logs;
        let info = svc.dispatch("runtime/loggingInfo", json!({})).await?;
        assert_eq!(info["level"], "debug");
        assert_eq!(info["includeSensitive"], false);
        let message = json!({"type":"user/message","data":{"source":{"kind":"user"},"content":"unpublished password=hiddenpass"}});
        logs.conversation(&message);
        assert!(logs.read("context.log").is_err());
        assert!(logs.read("../secrets.json").is_err());
        for level in ["trace", "debug", "info", "warn", "error"] {
            let info = svc
                .dispatch("runtime/loggingUpdate", json!({"level":level}))
                .await?;
            assert_eq!(info["level"], level);
        }
        assert!(
            svc.dispatch("runtime/loggingUpdate", json!({"level":"x"}))
                .await
                .is_err()
        );
        logs.rpc("sessions/prompt", true);
        assert!(!logs.read("app.log")?.contains("sessions/prompt"));
        logs.rpc("sessions/prompt", false);
        assert!(logs.read("app.log")?.contains("Error sessions/prompt"));
        assert_eq!(
            start()?.dispatch("runtime/loggingInfo", json!({})).await?["level"],
            "error"
        );
        logs.update(json!({"level":"trace","includeSensitive":true}))?;
        logs.conversation(&message);
        let context = logs.read("context.log")?;
        assert!(context.contains("unpublished") && !context.contains("hiddenpass"));
        assert!(logs.export(false, json!({})).is_err());
        let sensitive = logs.export(true, json!({}))?;
        let zip = zip::ZipArchive::new(std::fs::File::open(sensitive)?)?;
        assert!(zip.file_names().any(|name| name.ends_with("context.log")));
        let tui = start()?;
        tui.runtime.logs.update(json!({"includeSensitive":false}))?;
        logs.update(json!({"level":"debug"}))?;
        logs.conversation(&message);
        assert_eq!(
            std::fs::read_to_string(logs.dir.join("context.log"))?,
            context
        );
        assert_eq!(tui.runtime.logs.info(None)?["includeSensitive"], false);
        assert!(logs.export(true, json!({})).is_err());
        assert!(logs.read("context.log").is_err());
        let file = svc
            .dispatch(
                "runtime/loggingExport",
                json!({"includeSensitive":false,"download":true}),
            )
            .await?;
        let bytes = STANDARD.decode(file["base64"].as_str().unwrap())?;
        assert_eq!(bytes, std::fs::read(file["path"].as_str().unwrap())?);
        let mut zip = zip::ZipArchive::new(std::io::Cursor::new(bytes))?;
        assert!(zip.file_names().any(|name| name == "diagnostics.json"));
        for i in 0..zip.len() {
            let mut entry = zip.by_index(i)?;
            assert!(!entry.name().ends_with("context.log"));
            let mut body = String::new();
            entry.read_to_string(&mut body)?;
            assert!(!body.contains("unpublished"));
        }
        Ok(())
    }

    #[tokio::test]
    async fn previous_exits_include_their_session_log_directory() -> Result<()> {
        let temp = tempfile::tempdir()?;
        let start = || DshNshService::new(temp.path().into(), "nsh".into(), 0);
        let svc = start()?;
        svc.runtime.logs.crash("runtime", "exit code 42");
        let info = start()?.dispatch("runtime/loggingInfo", json!({})).await?;
        assert_eq!(info["crashes"][0]["reason"], "exit code 42");
        assert_eq!(info["crashes"][0]["dir"], json!(svc.runtime.logs.dir));
        Ok(())
    }
}
