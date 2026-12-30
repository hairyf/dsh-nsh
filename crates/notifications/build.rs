use std::{env, fs, path::PathBuf, process::Command};

fn run(command: &mut Command) {
    let status = command
        .status()
        .unwrap_or_else(|error| panic!("{command:?}: {error}"));
    assert!(status.success(), "{command:?} failed");
}

fn main() {
    let out = PathBuf::from(env::var_os("OUT_DIR").unwrap());
    let target = env::var("TARGET").unwrap();
    println!("cargo:rerun-if-changed=build.rs");
    match env::var("CARGO_CFG_TARGET_OS").unwrap().as_str() {
        "android" => {
            println!("cargo:rerun-if-changed=android");
            println!("cargo:rerun-if-env-changed=ANDROID_HOME");
            let sdk = PathBuf::from(env::var_os("ANDROID_HOME").expect("Android SDK"));
            let jar = sdk.join("platforms/android-36/android.jar");
            let d8 = fs::read_dir(sdk.join("build-tools"))
                .unwrap()
                .flatten()
                .map(|entry| entry.path().join("lib/d8.jar"))
                .filter(|p| p.is_file())
                .max()
                .expect("Android build-tools");
            run(Command::new("javac")
                .args(["-encoding", "UTF-8", "--release", "11", "-classpath"])
                .arg(&jar)
                .arg("-d")
                .arg(&out)
                .arg("android/Notices.java"));
            run(Command::new("java")
                .arg("-cp")
                .arg(d8)
                .args(["com.android.tools.r8.D8", "--min-api", "26", "--lib"])
                .arg(jar)
                .arg("--output")
                .arg(&out)
                .arg(out.join("dev/dshnsh/Notices.class")));
        }
        "macos" | "ios" => {
            println!("cargo:rerun-if-changed=apple");
            let ios = target.contains("ios");
            let simulator = target.ends_with("-sim") || target.starts_with("x86_64-apple-ios");
            let (sdk, deployment) = if !ios {
                ("macosx", "macosx11.0")
            } else if simulator {
                ("iphonesimulator", "ios15.0-simulator")
            } else {
                ("iphoneos", "ios15.0")
            };
            let arch = if target.starts_with("aarch64") {
                "arm64"
            } else {
                "x86_64"
            };
            let mut swift = Command::new("xcrun");
            swift.args([
                "--sdk",
                sdk,
                "swiftc",
                "-target",
                &format!("{arch}-apple-{deployment}"),
                "-parse-as-library",
                "-O",
                "-emit-library",
                "-static",
                "-module-name",
                "DSHNotifications",
                "apple/Notifications.swift",
            ]);
            if ios {
                swift.args([
                    "apple/Live.swift",
                    "apple/Classic.swift",
                    "apple/Bot.swift",
                    "apple/ClassicShared.swift",
                    "apple/BotShared.swift",
                ]);
            }
            run(swift.arg("-o").arg(out.join("libDSHNotifications.a")));
            println!("cargo:rustc-link-search=native={}", out.display());
            println!("cargo:rustc-link-lib=static=DSHNotifications");
            let tools = Command::new("xcrun")
                .args(["--find", "swiftc"])
                .output()
                .unwrap();
            let compiler = PathBuf::from(String::from_utf8(tools.stdout).unwrap().trim());
            let lib = compiler.parent().unwrap().parent().unwrap().join("lib");
            println!(
                "cargo:rustc-link-search=native={}",
                lib.join("swift").join(sdk).display()
            );
            println!("cargo:rustc-link-search=native=/usr/lib/swift");

            // Swift's #available checks use __isPlatformVersionAtLeast. Rust
            // links with -nodefaultlibs, so select the matching compiler-rt
            // archive from the same Xcode installation as the SDK.
            let resources = Command::new("xcrun")
                .args(["--sdk", sdk, "clang", "-print-resource-dir"])
                .output()
                .unwrap();
            assert!(resources.status.success(), "Clang resource directory");
            let root = PathBuf::from(String::from_utf8(resources.stdout).unwrap().trim());
            let runtime = match sdk {
                "macosx" => "osx",
                "iphonesimulator" => "iossim",
                _ => "ios",
            };
            println!(
                "cargo:rustc-link-search=native={}",
                root.join("lib/darwin").display()
            );
            println!("cargo:rustc-link-lib=static:-bundle=clang_rt.{runtime}");
        }
        _ => {}
    }
}
