use std::{env, path::Path};

fn main() {
    println!("cargo:rerun-if-changed=dsh-version.txt");
    let version = include_str!("dsh-version.txt").trim();
    println!("cargo:rustc-env=DSH_ENGINE_VERSION={version}");
    println!("cargo:rustc-check-cfg=cfg(dsh_offline)");
    println!("cargo:rerun-if-env-changed=DSH_NSH_OFFLINE_DIR");
    let Some(dir) = env::var_os("DSH_NSH_OFFLINE_DIR").filter(|s| !s.is_empty()) else {
        return;
    };
    let target = env::var("TARGET").unwrap();
    let dir = Path::new(&dir);
    assert!(
        dir.is_absolute() && dir.ends_with(&target) && env::var("HOST").unwrap() == target,
        "expected an absolute native offline directory for {target}"
    );
    println!("cargo:rustc-cfg=dsh_offline");
}
