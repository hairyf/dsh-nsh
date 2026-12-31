use std::{
    env, fs,
    path::{Path, PathBuf},
    process::Command,
};

fn sdk_file(dir: &Path, file: &str) -> PathBuf {
    fs::read_dir(dir)
        .expect("Android SDK")
        .flatten()
        .map(|entry| entry.path().join(file))
        .filter(|path| path.is_file())
        .max()
        .unwrap_or_else(|| panic!("Missing {file} in {dir:?}"))
}

fn java(name: &str) -> Command {
    let exe = format!("{name}{}", env::consts::EXE_SUFFIX);
    let path = env::var_os("JAVA_HOME").map(|home| PathBuf::from(home).join("bin").join(&exe));
    Command::new(path.filter(|p| p.is_file()).unwrap_or_else(|| exe.into()))
}

fn main() {
    println!("cargo:rerun-if-changed=android");
    if env::var("CARGO_CFG_TARGET_OS").as_deref() != Ok("android") {
        return;
    }
    for key in ["ANDROID_HOME", "ANDROID_SDK_ROOT", "JAVA_HOME"] {
        println!("cargo:rerun-if-env-changed={key}");
    }
    let sdk = PathBuf::from(
        env::var_os("ANDROID_HOME")
            .or_else(|| env::var_os("ANDROID_SDK_ROOT"))
            .expect("Android SDK"),
    );
    let jar = sdk_file(&sdk.join("platforms"), "android.jar");
    let d8 = sdk_file(&sdk.join("build-tools"), "lib/d8.jar");
    let out = PathBuf::from(env::var_os("OUT_DIR").unwrap());
    let classes = out.join("classes");
    fs::create_dir_all(&classes).unwrap();
    assert!(
        java("javac")
            .args(["--release", "11", "-encoding", "UTF-8", "-classpath"])
            .arg(&jar)
            .arg("-d")
            .arg(&classes)
            .arg("android/PairCamera.java")
            .status()
            .unwrap()
            .success()
    );
    let files = fs::read_dir(classes.join("dev/dshnsh"))
        .unwrap()
        .flatten()
        .map(|f| f.path());
    assert!(
        java("java")
            .arg("-cp")
            .arg(d8)
            .args(["com.android.tools.r8.D8", "--min-api", "26", "--lib"])
            .arg(jar)
            .arg("--output")
            .arg(&out)
            .args(files)
            .status()
            .unwrap()
            .success()
    );
}
