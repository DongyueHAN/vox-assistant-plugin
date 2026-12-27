#!/usr/bin/env python3
# SPDX-License-Identifier: GPL-3.0-only
"""Expand fixed official Rust Windows distribution as a private sysroot (no installer)."""
import argparse, hashlib, json, re, subprocess, tarfile
from pathlib import Path, PurePosixPath
NAME='rust-1.100.1-x86_64-pc-windows-msvc'
ARCHIVE_BYTES=206464308
ARCHIVE_SHA='655946d9919c6795f555c9e80086d77128ba27348794875bda22d5afe46f75a9'
COMPONENTS={'rustc','cargo','rust-std-x86_64-pc-windows-msvc'}
MAX_EXPANSION=3*1024**3
def digest(p):
    if p.is_symlink() or not p.is_file():raise ValueError('Regular archive required')
    with p.open('rb') as f:return hashlib.file_digest(f,'sha256').hexdigest()
def safe(parts):
    return all(p and p not in ('.','..') and not p.endswith(('.', ' ')) and not re.search(r'[\\:<>"|?*\x00-\x1f]',p) and not re.fullmatch(r'(con|prn|aux|nul|com[1-9]|lpt[1-9])(\..*)?',p,re.I) for p in parts)
def expand(archive,out):
    if archive.stat().st_size!=ARCHIVE_BYTES or digest(archive)!=ARCHIVE_SHA:raise ValueError('Official Rust archive size/SHA mismatch')
    if out.exists():raise ValueError('Private Rust root must be fresh')
    out.mkdir()
    count=0;total=0;selected=0;selected_paths=set();licenses=[]
    with tarfile.open(archive,'r|xz') as t:
        for m in t:
            count+=1
            if count>200000 or m.name.startswith('/') or not safe(m.name.split('/')):raise ValueError('Archive path/count')
            raw=PurePosixPath(m.name).parts
            if not raw or raw[0]!=NAME:raise ValueError('Unexpected official archive root')
            total+=m.size
            if total>MAX_EXPANSION:raise ValueError('Rust archive expansion cap exceeded')
            if len(raw)<3 or raw[1] not in COMPONENTS:continue
            if m.isdir():continue
            if not m.isfile():raise ValueError('Selected Rust component link/special member')
            rel=raw[2:]
            # Components contain installer manifest metadata and component
            # payloads. Direct copy only payload roots and license files.
            if len(rel)==1 and rel[0].startswith(('LICENSE','COPYRIGHT')):
                p=out/'licenses'/raw[1]/rel[0]
            elif rel[0] in ('bin','lib','libexec','share','etc'):
                p=out.joinpath(*rel)
            else:continue
            if p.name.upper().startswith(('LICENSE','COPYRIGHT')):licenses.append(p.relative_to(out).as_posix())
            key=str(p.relative_to(out)).lower()
            if key in selected_paths:raise ValueError('Merged component duplicate path: '+key)
            selected_paths.add(key);p.parent.mkdir(parents=True,exist_ok=True)
            n=0
            with t.extractfile(m) as src,p.open('xb') as dst:
                while chunk:=src.read(1024*1024):
                    n+=len(chunk)
                    if n>m.size:raise ValueError('Archive member expansion')
                    dst.write(chunk)
            if n!=m.size:raise ValueError('Truncated member')
            selected+=1
    rust=out/'bin/rustc.exe';cargo=out/'bin/cargo.exe'
    if not rust.is_file() or not cargo.is_file() or not any((out/'lib/rustlib/x86_64-pc-windows-msvc/lib').glob('libstd-*.rlib')):raise ValueError('Incomplete private Rust sysroot')
    rv=subprocess.check_output([str(rust),'--version','--verbose'],text=True)
    cv=subprocess.check_output([str(cargo),'--version'],text=True)
    sr=Path(subprocess.check_output([str(rust),'--print','sysroot'],text=True).strip()).resolve()
    if sr!=out.resolve() or 'release: 1.100.1' not in rv or 'host: x86_64-pc-windows-msvc' not in rv or not cv.startswith('cargo 1.100.1 '):raise ValueError('Private Rust executable identity mismatch')
    if not licenses:raise ValueError('Official Rust license notices missing')
    result={'archiveSha256':ARCHIVE_SHA,'archiveBytes':ARCHIVE_BYTES,'selectedFiles':selected,'rust':rv,'cargo':cv,'privateSysroot':True,'licenses':licenses,'rustcSha256':digest(rust),'cargoSha256':digest(cargo)}
    with (out/'portable-rust-receipt.json').open('x',encoding='utf8',newline='\n') as f:json.dump(result,f,indent=2);f.write('\n')
    print(json.dumps(result,indent=2))
if __name__=='__main__':
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument('--archive',type=Path,required=True);p.add_argument('--out',type=Path,required=True)
    a=p.parse_args();expand(a.archive.resolve(),a.out.resolve())
