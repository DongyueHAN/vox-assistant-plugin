#!/usr/bin/env python3
"""Build an offline worker-only ZIP; lab import explicitly distinct from fresh compile."""
import argparse, hashlib, importlib.util, json, os, pathlib, subprocess, sys, tempfile, zipfile
from pathlib import Path
BASE=Path(__file__).resolve().parent
def load(name,file):
    s=importlib.util.spec_from_file_location(name,BASE/file)
    m=importlib.util.module_from_spec(s);s.loader.exec_module(m);return m
x=load('classic_extract','setup-classic-extract.py')
pre=load('sdk_prepare','prepare-win-inputs.py')
build=load('offline_build','build-win-offline.py')
probe=load('worker_preflight','setup-worker-preflight.py')
OLD={
 'xiaoziears.exe':'807024a869f40271258c15a0f453227d12f45b1386cb70d6daed3972a7bff4b8',
 'xiaozitts.exe':'baaa1983778e802d6dde04b28d488e30083484de2ee4902f776c707d8b2e07b5'
}

def pack(result, out, provenance):
    receipt={'format':1,'platform':'win-x64','kind':provenance['kind'],'source':x.source_hashes(),'files':{},'build':provenance}
    for name in OLD:
        p=result/name;receipt['files'][name]={'sha256':x.digest(p),'bytes':p.stat().st_size}
    with zipfile.ZipFile(out,'x',compression=zipfile.ZIP_STORED) as z:
        for name in OLD:
            entry=zipfile.ZipInfo(name,date_time=(2020,1,1,0,0,0));entry.external_attr=0o100644<<16
            z.writestr(entry,(result/name).read_bytes())
        entry=zipfile.ZipInfo('worker-receipt.json',date_time=(2020,1,1,0,0,0));entry.external_attr=0o100644<<16
        z.writestr(entry,(json.dumps(receipt,sort_keys=True,indent=2)+'\n').encode())
    print(json.dumps({'zipBytes':out.stat().st_size,'sha256':x.digest(out),'provenance':receipt},indent=2))

def imported(old_native, out):
    sources={n:hashlib.sha256((old_native/n).read_bytes().replace(b'\r\n',b'\n')).hexdigest() for n in x.SOURCE_FILES}
    if sources!=x.source_hashes():raise ValueError('Prior source does not match current native files')
    target=old_native/'target/target/x86_64-pc-windows-msvc/release'
    for n,pin in OLD.items():
        if x.digest(target/n)!=pin:raise ValueError('Imported bytes differ from reviewed prior lab artifact')
    log=(old_native/'target/build.log').read_text(encoding='utf8')
    rust=json.loads((old_native/'target/target/.rustc_info.json').read_text(encoding='utf8'))
    if 'Finished' not in log or not any('rustc 1.100.1' in v.get('stdout','') for v in rust.get('outputs',{}).values()):raise ValueError('Prior build receipt missing')
    pack(target,out,{'kind':'imported-lab-only','previousBuildLogSha256':x.digest(old_native/'target/build.log'),'previousRustInfoSha256':x.digest(old_native/'target/target/.rustc_info.json'),'note':'Prior accepted build; source and executable pin checked. Not a new clean compilation or authorized public release.'})

def compile_worker(downloads,crate_cache,work,out):
    metadata,tools=probe.run_preflight()
    work.mkdir(exist_ok=False)
    for name in (pre.WHEEL, pre.ORT):pre.file_checked(downloads/name,pre.TOOL_PINS[name])
    sdk=work/'sdk'
    with zipfile.ZipFile(downloads/pre.WHEEL) as z:
        for entry in ('include/sherpa-onnx/c-api/c-api.h','lib/sherpa-onnx-c-api.lib'):
            pre.write_at(sdk/'sherpa',entry,pre.zip_slot(z,'sherpa_onnx/'+entry,25000000),pre.TOOL_PINS[entry])
    with zipfile.ZipFile(downloads/pre.ORT) as z:
        prefix=pre.ORT.removesuffix('.zip')+'/'
        for name in [n for n in z.namelist() if n.startswith(prefix+'include/') and n.endswith('.h')]+[prefix+'lib/onnxruntime.lib']:
            pre.write_at(sdk/'ort',name.removeprefix(prefix),pre.zip_slot(z,name,10000000))
    vendor=work/'cargo-vendor'
    count=build.cargo_vendor(x.NATIVE/'Cargo.lock',crate_cache,vendor)
    config=work/'cargo-config.toml'
    config.write_text('[source.crates-io]\nreplace-with="verified-vendor"\n[source.verified-vendor]\ndirectory='+json.dumps(str(vendor))+'\n[net]\noffline=true\n',encoding='utf8')
    for n in ('cargo-home','target','process-temp'):(work/n).mkdir()
    env={**os.environ,'CARGO_HOME':str(work/'cargo-home'),'CARGO_TARGET_DIR':str(work/'target'),'TEMP':str(work/'process-temp'),'TMP':str(work/'process-temp'),'CARGO_BUILD_JOBS':'2','CARGO_NET_OFFLINE':'true','SHERPA_ROOT':str(sdk/'sherpa'),'ORT_INCLUDE':str(sdk/'ort/include'),'ORT_LIB_DIR':str(sdk/'ort/lib')}
    environment_scrub = ('RUSTFLAGS','CARGO_ENCODED_RUSTFLAGS','RUSTC_WRAPPER','RUSTC_WORKSPACE_WRAPPER','RUSTDOCFLAGS','CARGO_BUILD_RUSTFLAGS','CARGO_BUILD_TARGET')
    for key in environment_scrub:env.pop(key,None)
    env.update({'RUSTC':tools['rustc'],'XIAOZI_CC':tools['cl'],'CARGO_TARGET_X86_64_PC_WINDOWS_MSVC_LINKER':tools['link']})
    subprocess.run([tools['cargo'],'--config',str(config),'build','--release','--locked','--offline','--bins','--target','x86_64-pc-windows-msvc','--manifest-path',str(x.NATIVE/'Cargo.toml')],cwd=work,check=True,env=env)
    pack(work/'target/x86_64-pc-windows-msvc/release',out,{'kind':'compiled',**metadata,'verifiedCrates':count,'vendorPins':{n:pre.TOOL_PINS[n] for n in (pre.WHEEL,pre.ORT)}})

if __name__=='__main__':
    p=argparse.ArgumentParser(); sub=p.add_subparsers(dest='action',required=True)
    c=sub.add_parser('build'); c.add_argument('--downloads',type=Path,required=True);c.add_argument('--crate-cache',type=Path,required=True);c.add_argument('--new-work',type=Path,required=True);c.add_argument('--out',type=Path,required=True)
    i=sub.add_parser('import-lab');i.add_argument('--previous-native',type=Path,required=True);i.add_argument('--out',type=Path,required=True)
    a=p.parse_args()
    if a.action=='build':compile_worker(a.downloads.resolve(),a.crate_cache.resolve(),a.new_work.resolve(),a.out.resolve())
    else:imported(a.previous_native.resolve(),a.out.resolve())
