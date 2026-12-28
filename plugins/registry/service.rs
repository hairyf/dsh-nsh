use super::*;

#[path = "../adapt/rewind/server/service.rs"]
mod rewind;
#[cfg(test)]
#[path = "../adapt/rewind/server/host_tests.rs"]
mod rewind_tests;
#[path = "../adapt/sidechat/server/service.rs"]
mod sidechat;
#[path = "../adapt/speech/server/service.rs"]
mod speech;
#[path = "../adapt/supermesh/server/install.rs"]
mod supermesh;

pub(super) use supermesh::configure_install;

#[derive(Default)]
pub(super) struct State {
    rewind_plan: Mutex<Option<rewind::Plan>>,
    side_sessions: Mutex<BTreeMap<String, sidechat::SideSession>>,
}

impl DshNshService {
    pub(super) async fn dispatch_extension(&self, action: &str, params: Value) -> Result<Value> {
        match action {
            "sessions/rewindAvailable" => self.rewind_available().await,
            "sessions/retractSteering" => self.retract_steering(params).await,
            "sessions/rewindPreview" => self.preview_rewind(params).await,
            "sessions/rewindCommit" => self.commit_rewind(params).await,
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
