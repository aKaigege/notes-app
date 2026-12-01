use std::{env, path::PathBuf, process::Command};

fn main() {
    if env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("macos") {
        let output = PathBuf::from(env::var("OUT_DIR").expect("OUT_DIR is set"));
        let source = PathBuf::from("src/macos/NativeTeleprompter.swift");
        let library = output.join("libnotes_native_teleprompter.a");
        let interview_source = PathBuf::from("src/macos/LiveInterview.swift");
        println!("cargo:rerun-if-changed={}", interview_source.display());
        let ai_source = PathBuf::from("src/macos/NativeMetadataAI.swift");
        println!("cargo:rerun-if-changed={}", ai_source.display());
        println!("cargo:rerun-if-changed={}", source.display());
        let status = Command::new("xcrun")
            .args(["swiftc", "-parse-as-library", "-emit-library", "-static"])
            .arg(&source)
            .arg(&ai_source)
            .arg(&interview_source)
            .args(["-o"])
            .arg(&library)
            .env("CLANG_MODULE_CACHE_PATH", output.join("clang-module-cache"))
            .env("SWIFT_MODULE_CACHE_PATH", output.join("swift-module-cache"))
            .status()
            .expect("Swift compiler is required for the native macOS teleprompter");
        assert!(
            status.success(),
            "unable to compile native macOS teleprompter"
        );
        println!("cargo:rustc-link-search=native={}", output.display());
        println!("cargo:rustc-link-lib=static=notes_native_teleprompter");
        println!("cargo:rustc-link-lib=framework=AppKit");
        println!("cargo:rustc-link-lib=framework=QuartzCore");
        println!("cargo:rustc-link-lib=framework=Speech");
        println!("cargo:rustc-link-lib=framework=CoreMedia");
        println!("cargo:rustc-link-arg=-Wl,-weak_framework,ScreenCaptureKit");
        println!("cargo:rustc-link-lib=framework=AVFoundation");
        println!("cargo:rustc-link-arg=-Wl,-weak_framework,FoundationModels");
        println!("cargo:rustc-link-arg=-Wl,-rpath,/usr/lib/swift");
    }
    tauri_build::build()
}
