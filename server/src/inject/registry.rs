use serde_json::Value;

#[path = "../../../runtime/archive/server/runtime.rs"]
mod archive;
#[path = "../../../plugins/builtin/connectors/server/imports.rs"]
mod connector_imports;
#[path = "../../../plugins/builtin/cua-animations/server/companions.rs"]
mod cua;
#[path = "../../../plugins/builtin/exec-host/server/runtime.rs"]
mod exec_host;
#[path = "../../../runtime/exec-host-ops/server/runtime.rs"]
mod exec_host_ops;
#[path = "../../../plugins/builtin/forge/server/session.rs"]
mod forge;
#[path = "../../../plugins/builtin/kernel/server/session.rs"]
mod kernel;
#[path = "../../../plugins/builtin/forge/server/profile.rs"]
mod profile;
#[path = "../../../runtime/remote-bash/server/runtime.rs"]
mod remote_bash;
#[path = "../../../plugins/builtin/rewind/server/runtime.rs"]
mod rewind;
#[path = "../../../plugins/builtin/timeline/server/transcript.rs"]
pub(crate) mod timeline;
#[path = "../../../plugins/builtin/rewind/server/transcript.rs"]
mod transcript;

pub(crate) struct HostConfig {
    pub(crate) ssh_password_hosts: bool,
}

pub use connector_imports::scan_external_mcp_imports;
pub(super) use cua::COMPANIONS;
pub(crate) use exec_host::{
    enabled as exec_host_enabled, hosts_file as ssh_hosts_file, local_workspaces,
};
pub(crate) use profile::migrate_default as migrate_profile;
pub(crate) use transcript::replacement_target;

pub(crate) fn configure_host(
    cmd: &mut std::process::Command,
    home: &std::path::Path,
    profile: &str,
    safe: bool,
) -> anyhow::Result<HostConfig> {
    rewind::configure(cmd, home, profile, safe)?;
    archive::configure(cmd, home, profile, safe)?;
    // The iOS host embeds DSH 0.3, which lacks execHostPolicy and a system SSH client.
    let ssh_password_hosts =
        !cfg!(target_os = "ios") && exec_host::configure(cmd, home, profile, safe)?;
    if ssh_password_hosts {
        exec_host_ops::configure(cmd, home, profile, safe)?;
        remote_bash::configure(cmd, home, profile, safe)?;
    }
    Ok(HostConfig { ssh_password_hosts })
}

pub(super) fn contribute<'a>(read: impl Fn(&str) -> &'a Value, blank: bool, selected: &mut Value) {
    forge::contribute(&read, selected);
    if !blank {
        kernel::contribute(read, selected);
    }
}
