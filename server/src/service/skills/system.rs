use std::path::{Path, PathBuf};

// Read from the running binary's npm installation, including updates installed
// side by side. A global CLI may keep its dependencies inside the dsh package.
pub(super) fn roots(binary: Option<&str>) -> Vec<PathBuf> {
    let mut roots = Vec::new();
    if let Some(bin) = binary.map(Path::new) {
        let modules = bin
            .ancestors()
            .find(|p| p.ends_with("node_modules"))
            .map(Path::to_owned)
            .or_else(|| bin.parent().map(|dir| dir.join("node_modules")));
        if let Some(modules) = modules {
            let namespace = modules.join("@deepseek-ai");
            let nested = namespace.join("dsh/node_modules/@deepseek-ai");
            let assets = [
                "dsh-agent-preset/skills",
                "dsh-skill-office/assets",
                #[cfg(windows)]
                "dsh-sandbox-windows-acl/assets",
            ];
            for asset in assets {
                if let Some(path) = [nested.join(asset), namespace.join(asset)]
                    .into_iter()
                    .find(|p| p.is_dir())
                {
                    roots.push(path);
                }
            }
        }
    }
    roots
}
