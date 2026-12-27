#!/usr/bin/env python3
# SPDX-License-Identifier: GPL-3.0-only
"""Create a reviewable worker source+notices release set; never publish or sign."""
import argparse, hashlib, importlib.util, json, os, tarfile, tempfile, tomllib, zipfile
from pathlib import Path
BASE=Path(__file__).resolve().parent; ROOT=BASE.parent.parent
def load(name,file):
    s=importlib.util.spec_from_file_location(name,BASE/file)
    m=importlib.util.module_from_spec(s);s.loader.exec_module(m);return m
x=load('classic_extract','setup-classic-extract.py')
inputs=load('worker_inputs','setup-worker-inputs.py')
BUILD_FILES=['setup-worker-release.py','setup-worker-preflight.py','setup-worker-inputs.py','setup-worker-source-release.py','setup-classic-extract.py','prepare-win-inputs.py','build-win-offline.py','assemble-win-offline.py','win-source-input-pins.json','setup-classic.md','setup-worker-rust-portable.py','setup-worker-release.md','test_setup_worker.py']
def entry(z,name,content):
    if not x.safe_part(name):raise ValueError('Invalid release archive member')
    info=zipfile.ZipInfo(name,date_time=(2020,1,1,0,0,0));info.external_attr=0o100644<<16
    z.writestr(info,content,compress_type=zipfile.ZIP_STORED)
def crate_info(crate,pin):
    row=inputs.verify(crate,pin)
    prefix=crate.name.removesuffix('.crate')+'/'
    with tarfile.open(crate,'r:gz') as z:
        manifest=z.getmember(prefix+'Cargo.toml')
        if not manifest.isfile() or manifest.size>512*1024:raise ValueError('Invalid crate Cargo.toml')
        meta=tomllib.loads(z.extractfile(manifest).read().decode('utf8'))['package']
        notes=[m.name.removeprefix(prefix) for m in z if m.isfile() and m.name.startswith(prefix) and ('license' in m.name.split('/')[-1].lower() or 'copying' in m.name.split('/')[-1].lower() or 'copyright' in m.name.split('/')[-1].lower())]
        if not meta.get('license') and not meta.get('license-file'):raise ValueError('Missing crate license metadata: '+crate.name)
        row.update({'license':meta.get('license') or ('see '+meta['license-file']),'licenseFiles':sorted(notes)})
    return row
def write_source(out,crate_cache):
    rows=[]; selected={'LICENSE':ROOT/'LICENSE'}
    selected.update({'packages/dsh-companion/native/'+name:x.NATIVE/name for name in x.SOURCE_FILES})
    selected.update({'tools/windows/'+name:BASE/name for name in BUILD_FILES})
    for p in inputs.locked_crates():
        crate=crate_cache/p[0];rows.append(crate_info(crate,p));selected['crates/'+p[0]]=crate
    pin={'format':1,'nativeSource':x.source_hashes(),'crateInputs':rows,'sdkInputs':[{'name':n,'url':u,'sha256':h,'bytes':b} for n,u,h,b in inputs.SDK_PINS]}
    with zipfile.ZipFile(out,'x',compression=zipfile.ZIP_STORED) as z:
        for rel,p in sorted(selected.items()):
            if not p.is_file() or p.is_symlink():raise ValueError('Invalid source release input')
            content=p.read_bytes()
            if not rel.startswith('crates/'):content=content.replace(b'\r\n',b'\n')
            entry(z,rel,content)
        entry(z,'SOURCE-PINS.json',(json.dumps(pin,sort_keys=True,indent=2)+'\n').encode())
    return pin
def write_notice(file,pin):
    lines=['# Vox Windows native worker notices','',
 'A complete candidate release set contains the two Vox GPL-3.0-only native workers and corresponding source, including exact Cargo.lock registry crates. A source-only manifest explicitly contains no compiled worker. The standalone source ZIP excludes proprietary compiler/SDK binaries, ONNX weights, reference audio, Python wheels, user data and DSH. Consult the source ZIP LICENSE and each crate’s complete upstream archive and notices.',
 '',
 'The official external build SDKs are Sherpa ONNX Core 2.0.3 (Apache-2.0; ONNX Runtime MIT and associated notices) and ONNX Runtime CPU SDK 1.28.2 (MIT). They are not bundled in the worker binary ZIP. The verified worker DLL inputs are obtained separately by VoxSetup. Vendor distribution notices and any applicable third-party rights still require release maintainer review. Model weights and reference audio have separate terms; not included here. Microsoft Build Tools and Windows SDK tools are not redistributed.',
 '',
 'Reproduce: use tools/windows/setup-worker-inputs.py and setup-worker-release.py build with fixed prereqs (Rust/Cargo 1.100.1, MSVC 14.44.35207, Windows SDK 10.0.22621.0), source input pins and local crate cache. See tools/windows/setup-classic.md.',
 '', '## Cargo registry licenses (as declared in the exact locked source archives)','']
    for row in pin['crateInputs']:
        lines.append('- '+row['name']+': '+row['license']+'; SHA-256 '+row['sha256']+'; included notice files: '+(', '.join(row['licenseFiles']) or 'see complete crate source'))
    with file.open('x',encoding='utf8',newline='\n') as f:f.write('\n'.join(lines)+'\n')
def artifact(file):return {'name':file.name,'bytes':file.stat().st_size,'sha256':x.digest(file)}
def main(crate_cache,out,worker=None):
    if out.exists():raise ValueError('Release output directory must be fresh')
    receipt=None
    if worker:
        with tempfile.TemporaryDirectory(prefix='verify-worker-',dir=out.parent) as d:
            receipt=x.check_worker(worker,Path(d))
        if receipt['kind']!='compiled':raise ValueError('Imported-lab-only artifact is not eligible for a release set')
    out.mkdir()
    source=out/'vox-worker-source.zip'; notice=out/'NOTICE.md'
    pin=write_source(source,crate_cache);write_notice(notice,pin)
    if worker:
        result={'kind':'compiled-candidate-not-published','platform':'win-x64','worker':artifact(worker),'source':artifact(source),'notice':artifact(notice),'sourcePins':pin,'build':receipt['build']}
        # Copy only an exact validated binary ZIP, not arbitrary directory trees.
        target=out/'vox-worker-win-x64.zip'
        with target.open('xb') as f:f.write(worker.read_bytes())
        result['worker']=artifact(target)
    else:
        result={'kind':'source-only-no-native-binary','platform':'win-x64','source':artifact(source),'notice':artifact(notice),'sourcePins':pin}
    with (out/'RELEASE-MANIFEST.json').open('x',encoding='utf8',newline='\n') as f:json.dump(result,f,sort_keys=True,indent=2);f.write('\n')
    print(json.dumps({k:v for k,v in result.items() if k in ('kind','source','notice','worker')},indent=2))
if __name__=='__main__':
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument('--crate-cache',type=Path,required=True);p.add_argument('--out',type=Path,required=True);p.add_argument('--worker-zip',type=Path)
    a=p.parse_args();main(a.crate_cache.resolve(),a.out.resolve(),a.worker_zip.resolve() if a.worker_zip else None)
