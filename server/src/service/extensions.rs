use super::*;

#[path = "../../../runtime/archive/server/service.rs"]
mod archive;
pub(super) use archive::ARCHIVE_API;
#[path = "../../../plugins/builtin/bot/server/compatibility.rs"]
mod bot;
#[cfg(any(
    target_os = "windows",
    target_os = "linux",
    target_os = "macos",
    target_os = "ios",
    target_os = "android"
))]
#[path = "../../../plugins/builtin/bot/server/live.rs"]
mod bot_live;
#[path = "../../../plugins/builtin/connectors/server/service.rs"]
mod connectors;
#[path = "../../../plugins/builtin/rewind/server/service.rs"]
mod rewind;
#[cfg(test)]
#[path = "../../../plugins/builtin/rewind/server/host_tests.rs"]
mod rewind_tests;
#[path = "../../../plugins/builtin/sidechat/server/service.rs"]
mod sidechat;
#[path = "../../../plugins/builtin/speech/server/service.rs"]
mod speech;
#[path = "../../../plugins/builtin/supermesh/server/install.rs"]
mod supermesh;
#[path = "../../../plugins/builtin/team/server/service.rs"]
mod team;
#[path = "../../../plugins/builtin/timeline/server/service.rs"]
mod timeline;

pub(super) use supermesh::configure_install;

pub(super) fn incompatible_version(name: &str, version: &str, runtime: &semver::Version) -> bool {
    bot::incompatible_version(name, version, runtime)
        || supermesh::incompatible_version(name, version, runtime)
}

#[derive(Default)]
pub(super) struct State {
    #[cfg(any(
        target_os = "windows",
        target_os = "linux",
        target_os = "macos",
        target_os = "ios",
        target_os = "android"
    ))]
    live_call: Mutex<Option<bot_live::Call>>,
    connector_accounts: Mutex<BTreeMap<String, connectors::Watch>>,
    rewind_plan: Mutex<Option<rewind::Plan>>,
    side_sessions: Mutex<BTreeMap<String, sidechat::SideSession>>,
}

impl State {
    pub(super) fn reset_watches(&self) {
        #[cfg(any(
            target_os = "windows",
            target_os = "linux",
            target_os = "macos",
            target_os = "ios",
            target_os = "android"
        ))]
        self.live_call.lock().unwrap().take();
        self.connector_accounts.lock().unwrap().clear();
    }
}

impl DshNshService {
    pub(super) async fn dispatch_extension(&self, action: &str, params: Value) -> Result<Value> {
        match action {
            "extensions/http" => {
                let conn = self.host_connection().await?;
                let response = conn.extension_http(params).await;
                let _lease = self.current_connection(&conn).await?;
                response
            }
            "team/update" | "team/default" => self.team_action(action, &params).await,
            "timeline/edit" => self.edit_timeline(params).await,
            a if a.starts_with("mcp/") => self.mcp_action(a, &params).await,
            a if a.starts_with("connectorAccounts/") => self.connector_accounts(a, &params).await,
            "sessions/rewindAvailable" => self.rewind_available().await,
            "sessions/retractSteering" => self.retract_steering(params).await,
            "sessions/rewindPreview" => self.preview_rewind(params).await,
            "sessions/rewindCommit" => self.commit_rewind(params).await,
            #[cfg(any(
                target_os = "windows",
                target_os = "linux",
                target_os = "macos",
                target_os = "ios",
                target_os = "android"
            ))]
            a if a.starts_with("voice/live") => self.live_voice(a, params).await,
            a if a.starts_with("voice/") => self.voice_action(a, params).await,
            "btw/ask" => self.ask_side_question(&params).await,
            "btw/list" => self.list_side_questions(&params).await,
            "btw/status" => self.sidechat_status().await,
            "btw/install" => self.install_sidechat().await,
            "btw/close" => self.close_side_question(&params),
            other => bail!("unknown dispatch action: {other}"),
        }
    }
}
