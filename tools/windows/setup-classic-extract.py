#!/usr/bin/env python3
"""Selective, bounded extraction of already verified classic voice archives."""
import argparse, hashlib, json, pathlib, re, stat, tarfile, zipfile
from pathlib import Path
BASE=Path(__file__).resolve().parent
SRC=BASE.parent.parent
NATIVE=SRC/'packages/dsh-companion/native'
SOURCE_FILES=['Cargo.lock','Cargo.toml','bridge.c','build.rs','numbers.json','src/audio.rs','src/ears.rs','src/main.rs','src/numbers.rs','src/review.rs','src/sense.rs']

def digest(p):
    with Path(p).open('rb') as f:return hashlib.file_digest(f,'sha256').hexdigest()

def source_hashes():
    return {name:hashlib.sha256((NATIVE/name).read_bytes().replace(b'\r\n',b'\n')).hexdigest() for name in SOURCE_FILES}

def safe_part(name):
    p=pathlib.PurePosixPath(name)
    return bool(name and not p.is_absolute() and '\\' not in name and ':' not in name and all(re.fullmatch(r'[A-Za-z0-9_.! -]+',part) and part not in ('.','..') and not part.endswith(('.', ' ')) for part in p.parts))

def write_member(reader, dst, size, limit):
    if size<1 or size>limit:raise ValueError('member size out of bounds')
    dst.parent.mkdir(parents=True,exist_ok=True)
    n=0
    with dst.open('xb') as f:
        while chunk:=reader.read(1024*1024):
            n+=len(chunk)
            if n>size:raise ValueError('member exceeded advertised size')
            f.write(chunk)
    if n!=size:raise ValueError('truncated member')

def extract_tar(archive, out, selected):
    seen=set(); count=0; total=0
    with tarfile.open(archive,'r|bz2') as t:
        for row in t:
            count+=1
            if count>2000 or not safe_part(row.name):raise ValueError('unsafe archive path/count')
            if row.isdir():continue
            if not row.isfile():raise ValueError('unsupported tar member')
            total+=row.size
            if total>2*1024**3:raise ValueError('archive expanded bound')
            if row.name not in selected:continue
            if row.name in seen:raise ValueError('duplicate member')
            dst,limit=selected[row.name]
            with t.extractfile(row) as f:write_member(f,out/dst,row.size,limit)
            seen.add(row.name)
    if seen!=set(selected):raise ValueError('missing selected tar member')

def extract_zip(archive,out,selected,exact=False):
    seen=set(); total=0
    with zipfile.ZipFile(archive) as z:
        if len(z.infolist())>4000:raise ValueError('too many zip members')
        for row in z.infolist():
            name=row.filename.rstrip('/')
            if not safe_part(name):raise ValueError('unsafe zip member')
            mode=row.external_attr>>16
            if stat.S_ISLNK(mode):raise ValueError('zip link')
            if row.is_dir():continue
            total+=row.file_size
            if total>2*1024**3:raise ValueError('archive expanded bound')
            if row.filename not in selected:
                if exact:raise ValueError('unexpected ZIP member')
                continue
            if row.filename in seen:raise ValueError('duplicate ZIP member')
            dst,lim=selected[row.filename]
            with z.open(row) as f:write_member(f,out/dst,row.file_size,lim)
            seen.add(row.filename)
    if seen!=set(selected):raise ValueError('missing selected ZIP member')

def check_worker(path,out):
    selected={n:(n,lim) for n,lim in [('xiaoziears.exe',20*1024**2),('xiaozitts.exe',20*1024**2),('worker-receipt.json',128*1024)]}
    extract_zip(path,out,selected,exact=True)
    r=json.loads((out/'worker-receipt.json').read_text(encoding='utf8'))
    if r.get('format')!=1 or r.get('platform')!='win-x64' or r.get('source')!=source_hashes() or r.get('kind') not in ('compiled','imported-lab-only'):raise ValueError('worker source identity mismatch')
    for n in ('xiaoziears.exe','xiaozitts.exe'):
        p=out/n
        if r['files'][n]!={'bytes':p.stat().st_size,'sha256':digest(p)}:raise ValueError('worker member mismatch')
        header=p.open('rb'); magic=header.read(2)
        header.seek(60); ptr=int.from_bytes(header.read(4),'little'); header.seek(ptr); signature=header.read(6); header.close()
        if magic!=b'MZ' or signature!=b'PE\x00\x00\x64\x86':raise ValueError('worker is not Windows x64 PE')
    return r

def assemble(stage,downloads,worker):
    stage.mkdir(exist_ok=False)
    def tar(key,base,slots):
        name=key+'.tar.bz2'
        extract_tar(downloads/name,stage,{key+'/'+n:(base+'/'+n,lim) for n,lim in slots})
    tar('sherpa-onnx-sense-voice-zh-en-ja-ko-yue-int8-2024-07-17','asr',[('model.int8.onnx',250000000),('tokens.txt',500000),('LICENSE',65536),('README.md',65536)])
    tar('sherpa-onnx-zipvoice-distill-int8-zh-en-emilia','zip-base',[('encoder.int8.onnx',10000000),('decoder.int8.onnx',140000000),('tokens.txt',100000),('lexicon.txt',20000000)])
    extract_zip(downloads/'sherpa_onnx_core-2.0.3-py3-none-win_amd64.whl',stage,{'sherpa_onnx/lib/'+n:('native/'+n,25000000) for n in ('onnxruntime.dll','sherpa-onnx-c-api.dll')})
    check_worker(worker,stage/'native')

if __name__=='__main__':
    p=argparse.ArgumentParser(); p.add_argument('stage',type=Path); p.add_argument('downloads',type=Path); p.add_argument('worker',type=Path)
    a=p.parse_args(); assemble(a.stage,a.downloads,a.worker)
