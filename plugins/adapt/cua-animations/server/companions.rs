use crate::inject::runtime::Companion;

pub(in crate::inject) const COMPANIONS: &[Companion] = &[
    #[cfg(all(windows, target_arch = "x86_64"))]
    Companion {
        id: "nsh-cua-animations",
        module: include_bytes!("../native/index.mjs"),
        assets: include_bytes!("../native/win32-x64.zip"),
        wheel_version: None,
        preload: None,
    },
    #[cfg(all(windows, target_arch = "x86_64"))]
    Companion {
        id: "nsh-cua-windows",
        module: include_bytes!("../native/wheel.mjs"),
        assets: include_bytes!("../native/win-x64-0.3.0-rc.2.zip"),
        wheel_version: Some("0.3.0-rc.2"),
        preload: Some(include_bytes!("../native/wheel.cjs")),
    },
];

#[cfg(all(test, windows, target_arch = "x86_64"))]
mod tests {
    use super::*;
    use crate::inject::runtime::configure;
    use anyhow::Result;
    use std::{
        fs,
        io::{Cursor, Read},
        path::Path,
        process::Command,
    };

    #[test]
    fn companions_follow_launch_mode_and_repair_stale_files() -> Result<()> {
        let home = tempfile::tempdir()?;
        let program = crate::install::current_platform_target()
            .unwrap()
            .binary_name;
        let version = Some("0.3.0-rc.2");
        let mut cmd = Command::new(program);
        configure(&mut cmd, home.path(), "nsh-safe", true, version);
        assert_eq!(cmd.get_args().count(), 0);
        assert_eq!(cmd.get_envs().count(), 0);
        assert!(!home.path().join("profiles").exists());
        let profile = home.path().join("profiles/nsh");
        fs::create_dir_all(&profile)?;
        let user_patch = profile.join("cordis.patch.yml");
        fs::write(&user_patch, "[]")?;
        for _ in 0..2 {
            let mut cmd = Command::new(program);
            cmd.env("NODE_OPTIONS", r#"--require "a b""#);
            configure(&mut cmd, home.path(), "nsh", false, version);
            let mut args = cmd.get_args();
            for companion in COMPANIONS {
                assert_eq!(args.next().unwrap(), "--patch");
                let patch = Path::new(args.next().unwrap());
                assert!(patch.starts_with(profile.join(".nsh")));
                assert!(fs::read_to_string(patch)?.contains(companion.id));
                let dir = patch.parent().unwrap();
                assert_eq!(fs::read(dir.join("index.mjs"))?, companion.module);
                if let Some(preload) = companion.preload {
                    let path = dir.join("preload.cjs");
                    assert_eq!(fs::read(&path)?, preload);
                    let path = path.to_string_lossy().replace('\\', "/");
                    let options = cmd.get_envs().next().unwrap().1.unwrap();
                    assert_eq!(
                        options,
                        format!(r#"--require "a b" --require="{path}""#).as_str()
                    );
                }
                let mut archive = zip::ZipArchive::new(Cursor::new(companion.assets))?;
                for i in 0..archive.len() {
                    let mut entry = archive.by_index(i)?;
                    let path = dir.join(entry.enclosed_name().unwrap());
                    let mut data = Vec::new();
                    entry.read_to_end(&mut data)?;
                    assert_eq!(fs::read(&path)?, data);
                    fs::write(path, "stale")?;
                }
            }
            assert!(args.next().is_none());
            assert_eq!(fs::read_to_string(&user_patch)?, "[]");
        }
        Ok(())
    }

    #[test]
    fn wheel_overlays_are_limited_to_the_matching_release() -> Result<()> {
        let home = tempfile::tempdir()?;
        let wheel = crate::install::current_platform_target()
            .unwrap()
            .binary_name;
        for (program, version) in [
            (wheel, Some("0.4.0-rc.1")),
            (wheel, None),
            ("node.exe", Some("0.3.0-rc.2")),
        ] {
            let mut cmd = Command::new(program);
            configure(&mut cmd, home.path(), "web", false, version);
            assert_eq!(cmd.get_args().count(), 2);
            assert_eq!(cmd.get_envs().count(), 0);
        }
        Ok(())
    }
}
