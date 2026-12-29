use serde_json::Value;

#[path = "../adapt/cua-animations/server/companions.rs"]
mod cua;
#[path = "../adapt/forge/server/session.rs"]
mod forge;
#[path = "../adapt/kernel/server/session.rs"]
mod kernel;
#[path = "../adapt/forge/server/profile.rs"]
mod profile;
#[path = "../adapt/rewind/server/runtime.rs"]
mod rewind;
#[path = "../adapt/rewind/server/transcript.rs"]
mod transcript;

pub(super) use cua::COMPANIONS;
pub(crate) use profile::migrate_default as migrate_profile;
pub(crate) use rewind::configure as configure_host;
pub(crate) use transcript::replacement_target;

pub(super) fn contribute<'a>(read: impl Fn(&str) -> &'a Value, blank: bool, selected: &mut Value) {
    forge::contribute(&read, selected);
    if !blank {
        kernel::contribute(read, selected);
    }
}
