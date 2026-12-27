#!/usr/bin/env python3
# SPDX-License-Identifier: GPL-3.0-only
"""Prepare only source-build inputs (no inference weights, no global installations)."""
import argparse, hashlib, json, os, re, subprocess, sys, tomllib, uuid
from pathlib import Path
BASE=Path(__file__).resolve().parent
NATIVE=BASE.parent.parent/'packages/dsh-companion/native'
SDK_PINS=[
 ('sherpa_onnx_core-2.0.3-py3-none-win_amd64.whl','https://files.pythonhosted.org/packages/86/60/267823e104a5856b38601784ae6ca388cd00f219b49c8e78de380ceb63b0/sherpa_onnx_core-2.0.3-py3-none-win_amd64.whl','798ba3803b6461bac9eca5a7f3927f04e7a54173155e3f0479e6abd89bb4bc59',17216593),
 ('onnxruntime-win-x64-1.28.2.zip','https://github.com/microsoft/onnxruntime/releases/download/v1.28.2/onnxruntime-win-x64-1.28.2.zip','c4eedd29489d5feca21866d054638416f3655bf6b18851b3b6b85c8313e95c35',78620837)
]
MAX_CRATE=32*1024**2
OWNER='vox-source-build-inputs-v1'
def digest(p):
    if p.is_symlink() or not p.is_file() or p.stat().st_nlink!=1 or p.resolve()!=p:raise ValueError('Direct regular file required')
    with p.open('rb') as f:return hashlib.file_digest(f,'sha256').hexdigest()
def locked_crates():
    rows=[]
    for p in tomllib.loads((NATIVE/'Cargo.lock').read_text(encoding='utf8'))['package']:
        if 'source' not in p:continue
        if p['source']!='registry+https://github.com/rust-lang/crates.io-index':raise ValueError('Non-registry Cargo input')
        n,v,h=p['name'],p['version'],p['checksum']
        if not re.fullmatch(r'[A-Za-z0-9_-]+',n) or not re.fullmatch(r'[0-9A-Za-z.+-]+',v) or not re.fullmatch(r'[a-f0-9]{64}',h):raise ValueError('Bad Cargo.lock pin')
        name=n+'-'+v+'.crate'
        rows.append((name,'https://static.crates.io/crates/'+n+'/'+name,h,None))
    return rows
def owner(root, create):
    if not root.is_absolute() or root.resolve()!=root or root.parent==root or root in [Path.home(),BASE.parent.parent]:raise ValueError('Dedicated direct absolute input root required')
    marker=root/'.vox-worker-inputs-owner'
    if not root.exists():
        if not create:raise ValueError('Offline input root does not exist')
        root.mkdir(parents=False)
    if root.is_symlink() or not root.is_dir():raise ValueError('Direct directory required')
    if marker.exists():
        if marker.is_symlink() or marker.read_text(encoding='utf8')!=OWNER+'\n':raise ValueError('Unknown source input owner')
    elif not any(root.iterdir()) and create:
        with marker.open('x',encoding='utf8',newline='\n') as f:f.write(OWNER+'\n')
    else:raise ValueError('Refusing nonempty unowned input directory')
def verify(p,pin):
    name,url,sha,exact=pin
    if not p.is_file() or not 0<p.stat().st_size<=(exact or MAX_CRATE) or exact is not None and p.stat().st_size!=exact or digest(p)!=sha:raise ValueError('Bad size/SHA for '+name)
    return {'name':name,'url':url,'sha256':sha,'bytes':p.stat().st_size}
def acquire(root,pin,offline):
    name,url,sha,exact=pin;n=root/name
    if n.exists():return verify(n,pin)
    if offline:raise ValueError('Missing offline input: '+name)
    temp=root/(name+'.partial-'+uuid.uuid4().hex)
    # Official registry and release hosts, cryptographic verification before use.
    # curl follows HTTPS-only redirects and enforces a byte bound.
    subprocess.run(['curl.exe','--fail','--silent','--show-error','--location','--max-redirs','5','--proto','=https','--proto-redir','=https','--connect-timeout','20','--max-time','600','--retry','2','--max-filesize',str(exact or MAX_CRATE),'--output',str(temp),url],check=True)
    r=verify(temp,pin);os.rename(temp,n);return r
def main(root,offline):
    owner(root,not offline)
    for sub in ('downloads','crates'):
        p=root/sub
        if not p.exists():
            if offline:raise ValueError('Absent offline input subdirectory: '+sub)
            p.mkdir()
        if p.resolve()!=p or p.is_symlink() or not p.is_dir():raise ValueError('Redirected input subdirectory')
    result=[acquire(root/'downloads',p,offline) for p in SDK_PINS]
    result += [acquire(root/'crates',p,offline) for p in locked_crates()]
    print(json.dumps({'schema':1,'inputs':result,'bytes':sum(x['bytes'] for x in result),'requiredSdk':len(SDK_PINS),'lockedCrates':len(locked_crates())},indent=2))
if __name__=='__main__':
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument('--input-root',type=Path,required=True);p.add_argument('--offline',action='store_true')
    a=p.parse_args();main(a.input_root,a.offline)
