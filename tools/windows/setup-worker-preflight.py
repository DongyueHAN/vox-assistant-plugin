#!/usr/bin/env python3
# SPDX-License-Identifier: GPL-3.0-only
"""Validate an already provisioned exact official Windows dev environment; no installations."""
import argparse, hashlib, json, os, platform, shutil, subprocess
from pathlib import Path
def digest(p):
    with Path(p).open('rb') as f:return hashlib.file_digest(f,'sha256').hexdigest()
def exe(name):
    p=shutil.which(name)
    if not p:raise ValueError('Required compiler missing: '+name)
    p=Path(p).resolve()
    if not p.is_file() or p.is_symlink():raise ValueError('Invalid compiler path: '+name)
    return p
def run_preflight():
    if os.name!='nt' or platform.machine().upper() not in ('AMD64','X86_64'):raise ValueError('Release build requires Windows x64')
    proxy=exe('rustc.exe');cl=exe('cl.exe');link=exe('link.exe')
    sysroot=Path(subprocess.check_output([str(proxy),'--print','sysroot'],text=True).strip()).resolve()
    rust=sysroot/'bin'/'rustc.exe';cargo=sysroot/'bin'/'cargo.exe'
    if not all(p.is_file() and p.resolve()==p for p in (rust,cargo)):raise ValueError('Selected real Rust/Cargo binary missing; proxy is not a compiler')
    rv=subprocess.check_output([str(rust),'--version','--verbose'],text=True)
    cv=subprocess.check_output([str(cargo),'--version'],text=True)
    if 'release: 1.100.1' not in rv or 'host: x86_64-pc-windows-msvc' not in rv or not cv.startswith('cargo 1.100.1 '):raise ValueError('Exact Rust/Cargo 1.100.1 x64 MSVC required')
    if os.environ.get('VCToolsVersion','').rstrip('\\/')!='14.44.35207' or os.environ.get('WindowsSDKVersion','').rstrip('\\/')!='10.0.22621.0':raise ValueError('Exact developer shell MSVC 14.44.35207 SDK 10.0.22621.0 required')
    vc=Path(os.environ['VCToolsInstallDir']).resolve();sdk=Path(os.environ['WindowsSdkDir']).resolve()
    if cl!=vc/'bin'/'Hostx64'/'x64'/'cl.exe' or link!=vc/'bin'/'Hostx64'/'x64'/'link.exe':raise ValueError('Compiler/linker do not belong to selected exact x64 MSVC installation')
    probe=subprocess.run([str(cl),'/Bv'],capture_output=True,text=True,errors='replace',timeout=30)
    details=probe.stdout+'\n'+probe.stderr
    if '19.44.' not in details and '14.44.' not in details:raise ValueError('Unexpected compiler version response')
    slots={
      'msvcStl':vc/'include'/'yvals_core.h','msvcLib':vc/'lib'/'x64'/'libcmt.lib',
      'sdkKernel32':sdk/'Lib'/'10.0.22621.0'/'um'/'x64'/'kernel32.lib',
      'sdkUcrt':sdk/'Lib'/'10.0.22621.0'/'ucrt'/'x64'/'ucrt.lib',
      'sdkHeaders':sdk/'Include'/'10.0.22621.0'/'um'/'Windows.h'
    }
    if not all(p.is_file() for p in slots.values()):raise ValueError('Exact MSVC or SDK headers/libs missing')
    # Metadata is path-free so the receipt can be exchanged without disclosing
    # user-specific local build directories. Actual path values are kept in-process.
    meta={'rust':rv,'cargo':cv,'msvc':'14.44.35207','windowsSdk':'10.0.22621.0',
          'compilerDigests':{k:digest(p) for k,p in [('rustc',rust),('cargo',cargo),('cl',cl),('link',link)]},
          'sdkSampleDigests':{k:digest(p) for k,p in slots.items()}}
    return meta,{'rustc':str(rust),'cargo':str(cargo),'cl':str(cl),'link':str(link)}
if __name__=='__main__':
    print(json.dumps(run_preflight()[0],indent=2))
