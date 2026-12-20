#!/usr/bin/env python3
"""Local Mac developer link proof; deliberately never emits a DSH plugin."""
import argparse, base64, hashlib, json, os, platform, re, shutil, subprocess
from pathlib import Path

PINS = {
    "include/sherpa-onnx/c-api/c-api.h":"1f738de63a206328253ff471edda96b011fa1bd6f2a028f82967a7761abc2edd",
    "include/onnxruntime_c_api.h":"7e47eb78563da119f740dc0ddfda96800e779e0bcbd169a9a49e9c10746c4cd5",
    # Exact locally identified runtime dylibs, not a claim that upstream
    # downloads reproduce these files byte-for-byte.
    "lib/libsherpa-onnx-c-api.dylib":"0a7562cab532282d3dda62d36fdb42b3fc472ac842b97a05e5f068d3fa8ee8fd",
    "lib/libonnxruntime.dylib":"b0613d0ae53199a83b05fa48e169211498e9d40d54beaa372068ebe5ec5b0929",
}
OFFICIAL_RELEASE={
    "archive":"https://github.com/k2-fsa/sherpa-onnx/releases/download/v2.0.3/sherpa-onnx-v2.0.3-osx-arm64-shared-lib.tar.bz2",
    "bytes":8997173,
    "sha256":"632ea83f617d9995f01a889cc61f19579e64b0964f67e84a3526a94a049d0c70",
    "memberRoot":"sherpa-onnx-v2.0.3-osx-arm64-shared-lib/lib/",
    "adaptation":"none: upstream already uses @rpath and @loader_path, valid ad hoc signature",
}
OFFICIAL_PINS={**PINS,
    "lib/libsherpa-onnx-c-api.dylib":"449a179b2349906debfe7c56333a9fc05e67db32e5d184291b0df177281e6180",
    "lib/libonnxruntime.dylib":"3567d114f7299d559993e536d605a6f46d7bc9d2542004accc80ee9bf5457f0b",
}
NATIVE_PROFILES={"verified-local":PINS,"official-sherpa-2.0.3":OFFICIAL_PINS}
ART_PINS={
    "portrait.webp":"bddd7fca4a36307eef592b8d9ee437f37a580011b9228c58b35ae47b944a2def",
    "mark.webp":"b4420b2d163e36f76426b43d474003b060725d42d4e25e8b884e54d679b0707c",
}
MAC_UI_PINS={**ART_PINS,
    "wake-1.pcm":"f7a7187d19c983b806b46f891150824590c6c97090db7829e8cb0f80ae126014",
    "wake-2.pcm":"016ff9d6e1552043042777d21d6d41c7cf4df781f3a1358782c7a16659ce2d5a",
    "wake-3.pcm":"e85ceb09a0a4196c5f0958b0608e8e808c923c37ac1353bceb66373972a82a4b",
}
SOURCE_PAYLOAD=(
    "LICENSE","THIRD-PARTY.md","cordis.patch.yml","demo/media-config.mjs","lib/index.js","package.json",
    "voice/dsh-route.mjs","voice/history-v1.mjs","voice/history.mjs","voice/input.js",
    "voice/journal-availability.mjs","voice/journal.mjs","voice/model.mjs","voice/native-output.mjs",
    "voice/pending-intent.mjs","voice/process.mjs","voice/provider-settings.mjs","voice/reviewed-mac-tts.mjs",
    "voice/safe-journal.mjs","voice/sense-ledger.mjs","voice/service.mjs","voice/settings.mjs",
    "voice/text-budget.mjs","voice/wire-contract.mjs","voice/work-intent.mjs",
)
PRIVATE=re.compile(rb"(?i)(?:/(?:Users|home)/[^/\s]{1,64}/|[A-Z]:[\\/]Users[\\/]|-----BEGIN [A-Z ]*PRIVATE KEY|\b(?:sk-|gh[pousr]_|github_pat_)[a-z0-9_-]{20,}|https?://[^\s/@]{1,128}@|data:(?:audio|image)/[^,\s]+;base64,[A-Za-z0-9+/]{40})")
LOCK="6ad9365f268bf2d6a98da58b0cfaa56cd26f5a11d63d19bde002d8be0bae1c1f"
TOOL={"sdk":"27.2","sdkBuild":"26B118","deployment":"11.0","rust":"1.98.0","nodeMajor":24}
def sha(p):
    with p.open("rb") as f:
        h=hashlib.sha256()
        for part in iter(lambda:f.read(1048576),b""):
            h.update(part)
        return h.hexdigest()
def require(cond,msg):
    if not cond: raise SystemExit(msg)
def ordinary(root, rel):
    cur=root
    for part in rel.split("/"):
        cur=cur/part
        require(not cur.is_symlink(),"symlink not allowed: "+rel)
    require(cur.is_file(),"missing file: "+rel)
    return cur
def root(p, label):
    q=Path(p).absolute()
    require(q.is_dir() and not q.is_symlink(),label+" must be a real directory")
    return q.resolve()
def run(c, env, cwd=None):
    p=subprocess.run(c,cwd=cwd,env=env,text=True,capture_output=True,timeout=180)
    if p.returncode: raise SystemExit("tool failed: "+Path(c[0]).name+" ("+str(p.returncode)+")")
    return p.stdout.strip()

def verify_ui(directory,pins):
    require(sorted(f.name for f in directory.iterdir())==sorted(set(pins)|{"manifest.json"}),"UI file set differs from requested profile")
    manifest=ordinary(directory,"manifest.json")
    require(manifest.stat().st_size<=4096,"UI manifest too large")
    def strict(pairs):
        result={}
        for key,value in pairs:
            require(key not in result,"duplicate UI manifest key")
            result[key]=value
        return result
    require(json.loads(manifest.read_text(),object_pairs_hook=strict)==pins,"UI manifest hashes do not match requested profile")
    for n,digest in pins.items():
        f=ordinary(directory,n)
        require(0<f.stat().st_size<=(144000 if n.endswith(".pcm") else 1048576),"UI input exceeds bounded size: "+n)
        if n.endswith(".pcm"):require(f.stat().st_size%2==0,"UI input is not PCM16 aligned: "+n)
        require(sha(f)==digest,"UI input content differs: "+n)

def main():
    a=argparse.ArgumentParser(description=__doc__)
    a.add_argument("--source",required=True,help="Mac arch source from an explicitly reviewed checkout")
    a.add_argument("--inputs",required=True,help="isolated named SDK headers + two reviewed runtimes")
    a.add_argument("--cargo-home",required=True,help="prepared trusted offline Rust registry cache")
    ui=a.add_mutually_exclusive_group()
    ui.add_argument("--shared-art",help="exact two approved WebP originals; no cue files")
    ui.add_argument("--mac-ui",help="exact two approved WebP originals plus three specifically authorized Mac PCM cues")
    a.add_argument("--native-profile",choices=NATIVE_PROFILES,default="verified-local",
                   help="explicitly opt in to the verified official package; existing local-lock recipe remains default")
    a.add_argument("--out",required=True,help="fresh private developer output directory")
    o=a.parse_args()
    require(platform.system()=="Darwin" and platform.machine()=="arm64","Apple Silicon Mac required")
    src=root(o.source,"source")
    own=root(o.inputs,"inputs")
    cache=root(o.cargo_home,"Cargo home")
    # Reject ambient Cargo wrappers/env and project- or cache-supplied Cargo
    # configs in this compact audited build path. Offline cache packages must
    # already have been acquired and checked by Cargo from trusted sources.
    for directory in [cache,src,src/"rust",*list(src.parents)]:
        for tail in (".cargo/config",".cargo/config.toml"):
            require(not (directory/tail).exists(),"ambient Cargo config not allowed")
    require(not (cache/"config").exists() and not (cache/"config.toml").exists(),"cache config not allowed")
    assert "darwin" in sys.platform
    out=Path(o.out).absolute()
    require(not out.exists() and not out.is_symlink() and out.parent.is_dir(),"choose a fresh developer output")
    require(src not in out.resolve().parents and own not in out.resolve().parents,"output must not be inside inputs/source")
    require(sha(ordinary(src,"rust/Cargo.lock"))==LOCK,"Cargo.lock does not match current reviewed baseline")
    pins=NATIVE_PROFILES[o.native_profile]
    files={rel:ordinary(own,rel) for rel in pins}
    mismatch=[r for r,p in files.items() if sha(p)!=pins[r]]
    require(not mismatch,"SDK input hashes differ for "+o.native_profile+": "+", ".join(mismatch))
    env={k:os.environ[k] for k in ("PATH","HOME","LANG","LC_ALL","TMPDIR","RUSTUP_HOME","DEVELOPER_DIR") if k in os.environ}
    require(run(["node","-p","process.versions.node.split('.')[0]"],env)==str(TOOL["nodeMajor"]),"Node major mismatch")
    require(run(["cargo","--version"],env).split()[1]==TOOL["rust"],"Cargo mismatch")
    require(run(["rustc","--version"],env).split()[1]==TOOL["rust"],"Rust mismatch")
    xc=["/usr/bin/xcrun","--sdk","macosx"]
    require(run(xc+["--show-sdk-version"],env)==TOOL["sdk"],"SDK version mismatch")
    require(run(xc+["--show-sdk-build-version"],env)==TOOL["sdkBuild"],"SDK build mismatch")
    sdk=run(xc+["--show-sdk-path"],env); clang=run(xc+["--find","clang"],env)
    for r,p in files.items():
        if r.startswith("lib/"):
            require("arm64" in run(["/usr/bin/lipo","-archs",str(p)],env).split(),"runtime is not arm64: "+r)
    ui_mode="mac-original" if o.mac_ui else ("public-shared-art" if o.shared_art else "asset-free")
    ui_input=o.mac_ui or o.shared_art
    art=root(ui_input,"UI inputs") if ui_input else None
    if art is not None:
        require(out.resolve()!=art and art not in out.resolve().parents,"output must not be inside UI inputs")
        verify_ui(art,MAC_UI_PINS if o.mac_ui else ART_PINS)
    require(out.resolve()!=cache and cache not in out.resolve().parents,"output must not be inside Cargo cache")
    planned={rel:ordinary(src,"plugin/"+rel) for rel in SOURCE_PAYLOAD}
    require(all(f.stat().st_size<150000 and b"\x00" not in f.read_bytes() and not PRIVATE.search(f.read_bytes()) for f in planned.values()),"source payload contains unsupported/private material")
    os.umask(0o077); out.mkdir(mode=0o700)
    env.update({"CARGO_HOME":str(cache),"CARGO_TARGET_DIR":str(out/"target"),
      "CARGO_NET_OFFLINE":"true","CARGO_PROFILE_RELEASE_STRIP":"none","SDKROOT":sdk,"XIAOZI_CC":clang,
      "SHERPA_ROOT":str(own),"ORT_INCLUDE":str(own/"include"),"XIAOZI_REMAP_ROOT":str(src),
      "MACOSX_DEPLOYMENT_TARGET":TOOL["deployment"]})
    run(["cargo","build","--offline","--locked","--release","--target","aarch64-apple-darwin","--features","ears","--bins"],env,src/"rust")
    target=out/"target/aarch64-apple-darwin/release"
    bins=out/"developer-native";bins.mkdir()
    linked={}
    for name,required in (("xiaozitts",["libsherpa-onnx-c-api.dylib"]),
                          ("xiaoziears",["libsherpa-onnx-c-api.dylib","libonnxruntime.dylib"])):
        product=bins/name
        shutil.copy2(target/name,product)
        require(run(["/usr/bin/lipo","-archs",str(product)],env)=="arm64","binary is not arm64")
        deps=run(["/usr/bin/otool","-L",str(product)],env).splitlines()[1:]
        dep_names=[line.strip().split(" (",1)[0] for line in deps]
        require(all("@rpath/"+n in dep_names for n in required),"recorded dependencies differ")
        require(all(x.startswith(("@rpath/","/usr/lib/","/System/Library/")) for x in dep_names),"unexpected non-system link path")
        load=run(["/usr/bin/otool","-l",str(product)],env)
        require("path @executable_path (offset " in load,"worker relative dylib load path absent")
        linked[name]=dep_names
    for rel,p in files.items():
        if rel.startswith("lib/"):
            dest=bins/p.name;shutil.copy2(p,dest)
            require(sha(dest)==pins[rel],"runtime changed during copy")
    renderer=out/"neutral-preview.cjs"
    env.update({"XIAOZI_ARCH_CLIENT_OUT":str(renderer),"XIAOZI_ARCH_NATIVE_OUTPUT":"1"})
    if art is not None:
        env["XIAOZI_ARCH_RENDER_ASSETS"]=str(art)
        if not o.mac_ui:env["XIAOZI_ARCH_RENDER_IMAGES_ONLY"]="1"
    run(["node","build-client.mjs"],env,src)
    run(["node","build-client.mjs","--check"],env,src)
    run(["node","--check",str(renderer)],env,src)
    rendered=renderer.read_bytes()
    pictures=re.findall(rb'"data:image/webp;base64,([A-Za-z0-9+/=]+)"',rendered)
    require(len(pictures)==(2 if art is not None else 0),"unexpected embedded images")
    match=re.findall(rb'(?m)^const bundledWakeClips=(\[(?:"[A-Za-z0-9+/=]+"(?:,"[A-Za-z0-9+/=]+"){2})?\]);',rendered)
    require(len(match)==1,"unexpected rendered cue declaration")
    pcm=json.loads(match[0])
    require(len(pcm)==(3 if o.mac_ui else 0),"unexpected rendered cue count")
    rendered_pins=[hashlib.sha256(base64.b64decode(b,validate=True)).hexdigest() for b in pictures+pcm]
    target_pins=list((MAC_UI_PINS if o.mac_ui else ART_PINS).values()) if art else []
    require(rendered_pins==target_pins,"rendered UI content differs")
    draft=out/"plugin-draft-NOT-INSTALLABLE";draft.mkdir()
    for relative,f in planned.items():
        rel=relative+".template" if relative in ("package.json","cordis.patch.yml") else relative
        dst=draft/rel;dst.parent.mkdir(parents=True,exist_ok=True);shutil.copyfile(f,dst)
    shutil.copyfile(renderer,draft/"lib/client.js")
    # Move our output closure, do not hard-link to source or duplicate it.
    payload_native=draft/"voice/native"
    bins.rename(payload_native)
    bins=payload_native
    require(not (draft/"package.json").exists() and not (draft/"cordis.patch.yml").exists(),"draft must not be registerable")
    (draft/"DO-NOT-INSTALL.txt").write_text("Developer staging only. No DSH registration, native execution or approved voice/cue/model bundle.\n")
    for f in ("tests/05-sentence-test.mjs","tests/06-hot-journal-test.mjs"):
        run(["node",f],env,src)
    chart={"schema":"mac-development-plugin-layout-v1","installable":False,
      "profileWritten":False,"startCommand":None,
      "provider":{"kind":"fake-or-disabled","configurationWritten":False,"credentialsIncluded":False},
      "available":{"plugin-draft-NOT-INSTALLABLE/voice/native":sorted(f.name for f in bins.iterdir()),
                   "neutral-preview.cjs":ui_mode,
                   "plugin-draft-NOT-INSTALLABLE":"static payload and linked workers; registration files are templates"},
      "notEmitted":["registerable plugin/package.json","registerable plugin/cordis.patch.yml","plugin registration","vendor/ws upstream runtime","license-bound runtime assets","signed host proof"],
      "plannedRelativePlacements":{"xiaoziears":"voice/native/xiaoziears","xiaozitts":"voice/native/xiaozitts",
        "libonnxruntime.dylib":"voice/native/libonnxruntime.dylib",
        "libsherpa-onnx-c-api.dylib":"voice/native/libsherpa-onnx-c-api.dylib",
        "neutral-preview.cjs":"lib/client.js"},
      "officialCompileHeaderSources":{
        "sherpa":"https://github.com/k2-fsa/sherpa-onnx/blob/v2.0.3/sherpa-onnx/c-api/c-api.h",
        "onnxruntime":"https://github.com/microsoft/onnxruntime/blob/v1.17.3/include/onnxruntime/core/session/onnxruntime_c_api.h"},
       "runtimeInputPolicy":"exact user-selected native profile; no fallback or auto-download",
      "nativeProfile":o.native_profile,"nativeInputHashes":pins,
      "officialOrigin":OFFICIAL_RELEASE if o.native_profile=="official-sherpa-2.0.3" else None}
    layout=out/"PLUGIN-LAYOUT-NOT-INSTALLABLE.json"
    layout.write_text(json.dumps(chart,indent=2,sort_keys=True)+"\n")
    record={"schema":"mac-developer-link-proof-v1","layoutSha256":sha(layout),"nativeProfile":o.native_profile,"scope":"not-a-plugin", "hostRun":False,
      "workerRun":False,"speechRun":False,"installable":False,"toolchain":TOOL,
      "nativeFiles":{f.name:sha(f) for f in sorted(bins.iterdir())},"linked":linked,
      "renderer":sha(renderer),"artMode":ui_mode,"imageCount":len(pictures),"cueCount":len(pcm),"nativeBuildInputsVerified":len(files),"macCues":bool(o.mac_ui),"draftFiles":{f.relative_to(draft).as_posix():sha(f) for f in sorted(draft.rglob("*")) if f.is_file()},"sourceTests":["05-sentence","06-hot-journal"],
      "blocked":["no verified release assembler/profile test","no approved deployable voice/model SDK bundle","no DSH host or install test"]}
    (out/"DEVELOPER-LINK-RECEIPT.json").write_text(json.dumps(record,indent=2,sort_keys=True)+"\n")
    print(json.dumps(record,sort_keys=True))

if __name__=="__main__":
    import sys
    main()
