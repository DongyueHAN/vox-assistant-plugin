use std::{env, path::PathBuf, process::Command};

fn main() {
    for name in [
        "SHERPA_ROOT",
        "ORT_INCLUDE",
        "SDKROOT",
        "XIAOZI_CC",
        "XIAOZI_REMAP_ROOT",
    ] {
        println!("cargo:rerun-if-env-changed={name}");
    }
    println!("cargo:rerun-if-changed=bridge.c");
    let sdk = PathBuf::from(env::var_os("SHERPA_ROOT").expect("set SHERPA_ROOT"))
        .canonicalize()
        .unwrap();
    let obj = PathBuf::from(env::var_os("OUT_DIR").unwrap()).join("bridge.o");
    println!(
        "cargo:rerun-if-changed={}/include/sherpa-onnx/c-api/c-api.h",
        sdk.display()
    );
    let mut clang = Command::new(env::var_os("XIAOZI_CC").unwrap_or_else(|| "clang".into()));
    if let Some(sdkroot) = env::var_os("SDKROOT") {
        clang.arg("-isysroot").arg(sdkroot);
    }
    if let Some(root) = env::var_os("XIAOZI_REMAP_ROOT") {
        let root = PathBuf::from(root);
        for flag in [
            "-ffile-prefix-map",
            "-fdebug-prefix-map",
            "-fmacro-prefix-map",
        ] {
            clang.arg(format!("{flag}={}=/xiaozi-build", root.display()));
        }
    }
    if env::var_os("CARGO_FEATURE_EARS").is_some() {
        let inc = PathBuf::from(env::var_os("ORT_INCLUDE").expect("set ORT_INCLUDE"))
            .canonicalize()
            .unwrap();
        println!(
            "cargo:rerun-if-changed={}/onnxruntime_c_api.h",
            inc.display()
        );
        clang.args(["-DXZ_EARS", "-I"]).arg(inc);
        println!("cargo:rustc-link-lib=dylib=onnxruntime");
    }
    assert!(clang
        .args(["-std=c11", "-Wall", "-Werror", "-O2", "-c", "bridge.c", "-I"])
        .arg(sdk.join("include"))
        .arg("-o")
        .arg(&obj)
        .status()
        .unwrap()
        .success());
    println!("cargo:rustc-link-arg={}", obj.display());
    println!("cargo:rustc-link-search=native={}/lib", sdk.display());
    println!("cargo:rustc-link-lib=dylib=sherpa-onnx-c-api");
    println!("cargo:rustc-link-arg=-Wl,-rpath,@executable_path");
}
