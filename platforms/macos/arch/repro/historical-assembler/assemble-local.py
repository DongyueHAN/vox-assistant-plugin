#!/usr/bin/env python3
"""One entry point for asset-free checks, local Mac assembly, and offline verification."""
import argparse
import gzip
import hashlib
import json
import os
import platform
import plistlib
import re
import shutil
import stat
import subprocess
import sys
import tarfile
import unicodedata
from pathlib import Path, PurePosixPath
from tempfile import TemporaryDirectory

BASE = Path(__file__).resolve().parent
REPO = BASE.parents[2]
PREFIX = 'platforms/macos/arch/'
LEGACY_SCHEMA = 'xiaozi-local-mac-candidate-v1'
SCHEMA = 'xiaozi-local-mac-candidate-v2'
PAYLOAD_POLICY = 'runtime-paths.json'
ARTIFACT_KINDS = ('internal-candidate', 'diagnostic-fixture')
PLUGIN_ID = 'dsh-purple-companion-p1a'
RUNTIME_ROLES = {'runtime','notice','testOnly'}
REQUIRED_RUNTIME_PATHS = {
    'plugin/cordis.patch.yml', 'plugin/demo/media-config.mjs',
    'plugin/lib/index.js', 'plugin/package.json',
}
# Current vendored component evidence: these files must keep the notice role.
# KWS SHA256SUMS is an independently pinned runtime asset, not a source notice.
REQUIRED_NOTICE_PATHS = {
    'plugin/LICENSE', 'plugin/THIRD-PARTY.md',
    'plugin/vendor/ws/LICENSE', 'plugin/vendor/ws/README.md',
    'plugin/voice/kws-wenetspeech/LICENSE', 'plugin/voice/kws-wenetspeech/NOTICE.md',
}
FIXTURE_MARKER = re.compile(r'(?:^|[.+-])(?:fixture|diagnostic|probe|overlay|experimental)(?:[.+-]|$)', re.I)
RECEIPT = 'LOCAL-BUILD-RECEIPT.json'
ARCHIVE = 'xiaozi-macos-arm64-INTERNAL.tar.gz'
LIBS = ('libsherpa-onnx-c-api.dylib', 'libonnxruntime.dylib')
PROGRAMS = ('xiaoziears', 'xiaozitts')
HEADER = 'sherpa-onnx/c-api/c-api.h'
ORT_HEADER = 'onnxruntime_c_api.h'
NAMES = ('portrait.webp', 'mark.webp', 'wake-1.pcm', 'wake-2.pcm', 'wake-3.pcm')
ASSETS = {
    'voice/asr/model.int8.onnx', 'voice/asr/tokens.txt', 'voice/silero_vad.onnx',
    'voice/studio/reference.txt', 'voice/studio/reference.wav', 'voice/studio/profile.json',
    'voice/wake-cues/SHA256SUMS',
    *('voice/native/'+x for x in LIBS),
    *('voice/studio/zipvoice/'+x for x in
      ('decoder.int8.onnx', 'encoder.int8.onnx', 'vocos_24khz.onnx', 'lexicon.txt', 'tokens.txt')),
    *('voice/kws-wenetspeech/'+x for x in
      ('decoder.int8.onnx', 'encoder.int8.onnx', 'joiner.int8.onnx', 'keywords.txt', 'tokens.txt', 'SHA256SUMS')),
}
GROUPS = {'assets': ASSETS, 'renderer': set(NAMES), 'headers': {HEADER, ORT_HEADER}}
HEX = re.compile(r'[a-f0-9]{64}\Z')
PRIVATE_PATH = re.compile(
    rb'(?i)(?:/[U]sers/[^/\s]{1,64}/|/[h]ome/[^/\s]+/|[A-Z]:[\\/]Users[\\/]|'
    rb'/(?:private/)?var/folders/|/(?:private/)?tmp/[^/\s]+\b)'
)

def require(ok, message):
    if not ok:
        raise ValueError(message)

def sha_stream(f):
    h = hashlib.sha256()
    for block in iter(lambda: f.read(1024*1024), b''):
        h.update(block)
    return h.hexdigest()

def sha(p):
    with p.open('rb') as f:
        return sha_stream(f)

def json_text(x):
    return json.dumps(x, ensure_ascii=False, indent=2, sort_keys=True)+'\n'

def strict_obj(pairs):
    data = {}
    for k, v in pairs:
        require(k not in data, 'duplicate manifest/receipt key')
        data[k] = v
    return data

def read_json(p):
    return json.loads(p.read_text(encoding='utf8'), object_pairs_hook=strict_obj)

def valid_rel(rel):
    if not isinstance(rel, str) or not rel or '\\' in rel or any(ord(c)<32 for c in rel):
        return False
    p = PurePosixPath(rel)
    return not p.is_absolute() and p.as_posix()==rel and all(n not in ('..','.') for n in p.parts)

def safe_path(root, rel):
    require(valid_rel(rel), 'unsafe relative path')
    require(root.is_dir() and not root.is_symlink(), 'invalid input directory')
    p = root
    for i, part in enumerate(PurePosixPath(rel).parts):
        p = p/part
        mode = p.lstat()
        if i+1==len(PurePosixPath(rel).parts):
            require(stat.S_ISREG(mode.st_mode) and mode.st_nlink==1, 'non-regular input: '+rel)
        else:
            require(stat.S_ISDIR(mode.st_mode), 'non-directory parent: '+rel)
    return p

def private_inputs(manifest):
    require(isinstance(manifest, dict) and set(manifest)==set(GROUPS), 'input groups must be assets, renderer, headers')
    for section, names in GROUPS.items():
        actual = manifest[section]
        require(isinstance(actual,dict) and set(actual)==names, 'unexpected names in '+section)
        require(all(isinstance(h,str) and HEX.fullmatch(h) for h in actual.values()), 'invalid input SHA-256')
    return manifest

def copy_verified(root, rel, out, value):
    src=safe_path(root,rel)
    out.parent.mkdir(parents=True,exist_ok=True)
    with src.open('rb') as f, out.open('xb') as g:
        shutil.copyfileobj(f,g,1024*1024)
    require(sha(out)==value,'input SHA-256 mismatch: '+rel)
    out.chmod(0o644)

def git(*args):
    return subprocess.check_output(['git','-C',str(REPO),*args])

def env_defaults():
    # Never inherit model/provider tokens, DYLD overrides, NODE_OPTIONS, or Cargo flags.
    return {k:os.environ[k] for k in ('PATH','HOME','LANG','TMPDIR','CARGO_HOME','RUSTUP_HOME','DEVELOPER_DIR') if k in os.environ}

def run(argv, cwd, env=None, timeout=900):
    p=subprocess.run(argv,cwd=cwd,env=env_defaults() if env is None else env,check=False,
                     stdout=subprocess.PIPE,stderr=subprocess.STDOUT,timeout=timeout)
    # A subprocess may include host-local paths; do not persist raw output in receipts.
    if p.returncode:
        lines=p.stdout.decode(errors='replace').splitlines()
        last=[line for line in lines if re.search(r'error|warning|dyld|ld:|Caused by|undefined symbol|Library not loaded',line,re.I)][-10:] or lines[-5:]
        diagnostic=re.sub(rb"(?i)(?:/(?:Users|home|(?:private/)?var/folders|(?:private/)?tmp)/)[^\x00\r\n'\"),;]*",
                          b'<local-path>', '\n'.join(last).encode()).decode()
        raise ValueError('failed '+Path(argv[0]).name+' ('+str(p.returncode)+'): '+diagnostic)
    return p.stdout

def tracked(revision):
    if revision is None:
        paths=git('ls-files','-z')
    else:
        paths=git('ls-tree','-r','--name-only','-z',revision)
    return sorted(x for x in paths.decode().split('\0') if x.startswith(PREFIX))

def snapshot(dest, revision):
    dest=dest.resolve()
    inputs={}
    for name in tracked(revision):
        short=name[len(PREFIX):]
        require(valid_rel(short), 'invalid source file name')
        if revision is None:
            blob=safe_path(BASE,short).read_bytes()
        else:
            blob=git('show',revision+':'+name)
        inputs[short]=hashlib.sha256(blob).hexdigest()
        p=dest/short
        p.parent.mkdir(parents=True,exist_ok=True)
        p.write_bytes(blob)
    require('build-client.mjs' in inputs and 'rust/Cargo.lock' in inputs, 'source snapshot incomplete')
    for path in sorted((dest/'rust').rglob('*.rs')):
        for rel in re.findall(r'include_(?:str|bytes)!\(\s*"([^"]+)"\s*\)',path.read_text()):
            payload=(path.parent/rel).resolve()
            require(payload.is_relative_to(dest/'rust') and payload.is_file()
                    and payload.relative_to(dest).as_posix() in inputs,
                    'Rust compile-time fixture is missing from the tracked snapshot')
    return inputs

def source_checks(snap):
    # The asset-free renderer has empty placeholders; even existing illustrations in the legacy
    # tracked client are not an authorization or a positional source of candidate assets.
    run(['node','build-client.mjs'],snap)
    run(['node','build-client.mjs','--check'],snap)
    run(['node','--check','plugin/lib/client.js'],snap)
    trials={}
    for script in sorted((snap/'tests').glob('*-test.mjs')):
        name=script.relative_to(snap).as_posix()
        output=run(['node',name],snap,timeout=90)
        trials[name]={'sha256':sha(script),'exitCode':0,
                      'stdoutSha256':hashlib.sha256(output).hexdigest()}
    require(bool(trials),'no source regression cases')
    return trials

def runtime_files(directory):
    names, seen = {}, set()
    for p in sorted(directory.rglob('*')):
        rel=p.relative_to(directory).as_posix()
        norm=unicodedata.normalize('NFC',rel).casefold()
        require(valid_rel(rel) and norm not in seen,'unsafe or colliding package path')
        seen.add(norm)
        st=p.lstat()
        if stat.S_ISDIR(st.st_mode):
            continue
        require(stat.S_ISREG(st.st_mode) and st.st_nlink==1,'unexpected package file type: '+rel)
        names[rel]={'sha256':sha(p),'bytes':st.st_size,'mode':stat.S_IMODE(st.st_mode)}
    return names

def native_closure(plugin, *, scan_own):
    root=plugin/'voice/native'
    names=set(LIBS+PROGRAMS)
    require({p.name for p in root.iterdir()}==names,'unexpected native dependency set')
    graph={}
    for name in sorted(names):
        p=safe_path(root,name)
        mode=stat.S_IMODE(p.stat().st_mode)
        expected=0o755 if name in PROGRAMS else 0o644
        require(mode==expected,'unexpected native mode: '+name)
        text=run(['/usr/bin/file','-b',str(p)],plugin).decode()
        require('Mach-O' in text and 'arm64' in text and 'universal' not in text, 'expected arm64 Mach-O')
        run(['/usr/bin/codesign','--verify','--strict',str(p)],plugin)
        build=run(['/usr/bin/otool','-l',str(p)],plugin).decode()
        paths=re.findall(r'cmd LC_RPATH\s+cmdsize \d+\s+path (\S+)',build)
        wanted='@executable_path' if name in PROGRAMS else '@loader_path'
        require(paths==[wanted],'unexpected or missing relative runpath: '+name)
        graph[name]=[]
        for line in run(['/usr/bin/otool','-L',str(p)],plugin).decode().splitlines()[1:]:
            dep=line.strip().split(' (',1)[0]
            require(dep.startswith(('/usr/lib/','/System/Library/')) or
                    any(dep==root+'/'+n for root in ('@rpath','@loader_path','@executable_path') for n in LIBS),
                    'non-system dependency outside allowed bundle')
            graph[name].append(dep)
        if name in PROGRAMS and scan_own:
            require(not PRIVATE_PATH.search(p.read_bytes()), 'local absolute path in executable: '+name)
    return graph

def capture(argv, cwd):
    raw=run(argv,cwd).decode().strip()
    # Version strings only: neither tool locations nor SDK/checkout paths are recorded.
    return PRIVATE_PATH.sub(b'<local-path>',raw.encode()).decode()

def native_build(snap,tmp,plugin,headers,args):
    require(platform.system()=='Darwin' and platform.machine()=='arm64','local build requires Apple Silicon macOS')
    sdk=tmp/'verified-sdk'
    staged_ort=sdk/'include'
    copy_verified(args.sherpa_include,HEADER,staged_ort/HEADER,headers[HEADER])
    copy_verified(args.ort_include,ORT_HEADER,staged_ort/ORT_HEADER,headers[ORT_HEADER])
    for name in LIBS:
        p=sdk/'lib'/name
        p.parent.mkdir(parents=True,exist_ok=True)
        shutil.copyfile(plugin/'voice/native'/name,p)
    sdkroot=run(['/usr/bin/xcrun','--sdk','macosx','--show-sdk-path'],snap).decode().strip()
    clang=run(['/usr/bin/xcrun','--sdk','macosx','--find','clang'],snap).decode().strip()
    target=tmp/'cargo-target'
    cargo=env_defaults()
    sysroot=run(['rustc','--print','sysroot'],snap,cargo).decode().strip()
    remap=[
        (str(tmp),'/xiaozi-build'),
        (str(Path(cargo.get('CARGO_HOME',str(Path.home()/'.cargo'))).resolve()),'/cargo-home'),
        (str(Path(sysroot).resolve()),'/rust-sysroot'),
        (str(Path(cargo.get('RUSTUP_HOME',str(Path.home()/'.rustup'))).resolve()),'/rustup-home'),
        (str(Path.home()),'/build-home'),
    ]
    # rustc resolves overlapping source prefix options in reverse argument order.
    ordered=sorted(remap,key=lambda item:len(item[0]))
    cargo.update({'CARGO_TARGET_DIR':str(target), 'CARGO_INCREMENTAL':'0','CARGO_NET_OFFLINE':'true',
                  'SHERPA_ROOT':str(sdk),'ORT_INCLUDE':str(staged_ort),'SDKROOT':sdkroot,
                  'MACOSX_DEPLOYMENT_TARGET':'11.0','XIAOZI_CC':clang,
                  'XIAOZI_REMAP_ROOT':str(tmp),
                  'CARGO_ENCODED_RUSTFLAGS':'\x1f'.join('--remap-path-prefix='+old+'='+new for old,new in ordered)})
    test_cmd=['cargo','test','--manifest-path','rust/Cargo.toml','--offline','--locked','--features','ears','--bins']
    run([*test_cmd,'--no-run'],snap,cargo)
    # Test executables resolve verified libraries beside their isolated Cargo binaries.
    # Never use the user's DYLD lookups or add a machine-specific path to release rpaths.
    for name in LIBS:
        shutil.copyfile(sdk/'lib'/name,target/'debug/deps'/name)
    run(test_cmd,snap,cargo)
    run(['cargo','build','--manifest-path','rust/Cargo.toml','--offline','--locked','--release','--features','ears','--bins'],snap,cargo)
    for name in PROGRAMS:
        binary=plugin/'voice/native'/name
        shutil.copyfile(safe_path(target/'release',name),binary)
        binary.chmod(0o755)
        run(['/usr/bin/codesign','--force','--sign','-',str(binary)],snap)
    return {'rustc':capture(['rustc','-Vv'],snap),'cargo':capture(['cargo','-V'],snap),
            'clang':capture([clang,'--version'],snap),
            'xcodeSDK':capture(['/usr/bin/xcrun','--sdk','macosx','--show-sdk-version'],snap),
            'xcodeSDKBuild':capture(['/usr/bin/xcrun','--sdk','macosx','--show-sdk-build-version'],snap),
            'target':'aarch64-apple-darwin','minimumTarget':'11.0',
            'lockSha256':sha(snap/'rust/Cargo.lock'),'pathPolicy':'remap-and-reject-local-paths-in-own-Mach-O'}

def stable_tar(directory, files, out):
    with out.open('xb') as raw, gzip.GzipFile(filename='',mode='wb',fileobj=raw,mtime=0) as stream:
        with tarfile.open(mode='w|',fileobj=stream,format=tarfile.PAX_FORMAT) as arc:
            for rel, row in sorted(files.items()):
                info=tarfile.TarInfo('plugin/'+rel)
                info.size=row['bytes']
                info.mode=row['mode']
                with (directory/rel).open('rb') as f:
                    arc.addfile(info,f)

def verify_tar(path, expected):
    observed={}
    with tarfile.open(path,'r|gz') as arc:
        for info in arc:
            require(info.isfile() and info.name.startswith('plugin/'), 'unexpected archive entry')
            rel=info.name[len('plugin/'):]
            require(valid_rel(rel) and rel in expected and rel not in observed,'unsafe/extra/duplicate archive entry')
            with arc.extractfile(info) as f:
                observed[rel]={'sha256':sha_stream(f),'bytes':info.size,'mode':info.mode}
    require(observed==expected,'archive payload does not match the manifest')

def identify_host(cli):
    p=cli.resolve(strict=True)
    require(p.is_file(),'supplied DSH CLI is not a file')
    bundle=next((parent for parent in p.parents if parent.suffix=='.app'),None)
    identity={'evidence':'cli-identified','cliSha256':sha(p),'cliBytes':p.stat().st_size}
    if bundle is not None:
        identity['evidence']='app-cli-identified'
        with safe_path(bundle,'Contents/Info.plist').open('rb') as f:
            info=plistlib.load(f)
        executable=info['CFBundleExecutable']
        require(valid_rel(executable) and '/' not in executable,'invalid host executable name')
        identity['codeSha256']=sha(safe_path(bundle,'Contents/MacOS/'+executable))
        asar=bundle/'Contents/Resources/app.asar'
        if asar.is_file():
            identity['asarSha256']=sha(safe_path(bundle,'Contents/Resources/app.asar'))
        identity['version']=str(info.get('CFBundleShortVersionString','unknown'))
    target=bundle or p
    options=['--deep'] if bundle is not None else []
    status=subprocess.run(['/usr/bin/codesign','--verify','--strict',*options,str(target)],
                          env=env_defaults(),stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL,
                          check=False,timeout=90)
    identity['signature']='verified' if status.returncode==0 else 'unverified'
    return identity

def host_report(args,snap,plugin):
    host={'evidence':'not-supplied','test':'not-run'}
    if args.dsh_cli is not None:
        host={**identify_host(args.dsh_cli),'test':'not-run'}
        if args.prove_host:
            require(host['signature']=='verified','DSH host signature could not be verified; no host test started')
            cmd=['node','tests/mac-signed-real.mjs']
            env={**env_defaults(),'XIAOZI_DSH_CLI':str(args.dsh_cli.resolve()),'XIAOZI_ARCH_RUNTIME':str(plugin)}
            output=run(cmd,snap,env,timeout=240)
            host.update(test='passed-synthetic-isolated',stdoutSha256=hashlib.sha256(output).hexdigest(),
                        testSha256=sha(snap/'tests/mac-signed-real.mjs'))
    else:
        require(not args.prove_host,'isolated host proof requires --dsh-cli')
    return host

def policy_payload(source, policy):
    """Return only classified runtime and notices, never test-only paths."""
    require(isinstance(policy,dict) and set(policy)==RUNTIME_ROLES, 'wrong payload role set')
    actual={n for n in source if n.startswith('plugin/')}
    seen=set()
    chosen=set()
    for role, names in policy.items():
        require(isinstance(names,list) and all(isinstance(n,str) for n in names)
                and names==sorted(set(names)), 'invalid or duplicate payload names')
        for rel in names:
            require(valid_rel(rel) and rel.startswith('plugin/') and rel not in seen, 'unsafe or multiply classified payload path')
            seen.add(rel)
        if role!='testOnly':
            chosen.update(names)
    require(seen==actual,'payload policy must classify every tracked plugin path exactly once')
    require(REQUIRED_RUNTIME_PATHS<=set(policy['runtime']),'required paths must retain the runtime role')
    require(REQUIRED_NOTICE_PATHS<=set(policy['notice']),'required component notices must retain the notice role')
    return chosen

def expect_package(source, policy=None):
    # v1 artifacts used every tracked plugin path. Keep their pinned integrity verifiable.
    selected={p for p in source if p.startswith('plugin/')} if policy is None else policy_payload(source,policy)
    return {p[len('plugin/'):] for p in selected}|ASSETS|{
        'lib/client.js',*('voice/native/'+n for n in PROGRAMS)
    }

def stage_plugin_sources(snap, staging, source, policy):
    for rel in sorted(policy_payload(source,policy)):
        q=staging/rel
        q.parent.mkdir(parents=True,exist_ok=True)
        shutil.copyfile(safe_path(snap,rel),q)
        q.chmod(0o644)

def validate_kind(metadata, kind):
    require(kind in ARTIFACT_KINDS and metadata.get('name')==PLUGIN_ID and metadata.get('private') is True,
            'wrong artifact kind or plugin identity')
    v=metadata.get('version')
    require(isinstance(v,str) and bool(v),'missing plugin version')
    fixture=bool(FIXTURE_MARKER.search(v))
    require(fixture==(kind=='diagnostic-fixture'),'diagnostic marker and artifact kind disagree')

def require_runtime_kind(schema, kind, metadata, system, machine):
    require(schema==SCHEMA and kind=='internal-candidate','not a classified internal runtime candidate')
    validate_kind(metadata,kind)
    require(system=='Darwin' and machine=='arm64','internal runtime eligibility must be checked on Apple Silicon macOS')

def build(args):
    git('diff-index','--quiet','HEAD','--')
    run([sys.executable,'-B','scripts/audit.py'],REPO)
    revision=git('rev-parse','HEAD').decode().strip()
    tree=git('rev-parse',revision+'^{tree}').decode().strip()
    inputs=private_inputs(read_json(args.input_manifest))
    out=args.out.resolve()
    require(not out.is_relative_to(REPO) and not out.exists(),'choose a fresh output outside the repository')
    require(out.parent.is_dir(),'output parent must already exist')
    with TemporaryDirectory(prefix='xiaozi-candidate-',dir=out.parent) as td:
        temp=Path(td)
        snap=temp/'source'
        source=snapshot(snap,revision)
        trials=source_checks(snap)
        staging=temp/'delivery'
        plugin=staging/'plugin'
        policy=read_json(safe_path(snap,PAYLOAD_POLICY))
        metadata=read_json(safe_path(snap,'plugin/package.json'))
        validate_kind(metadata,args.artifact_kind)
        stage_plugin_sources(snap,staging,source,policy)
        for rel in sorted(ASSETS):
            copy_verified(args.assets,rel,plugin/rel,inputs['assets'][rel])
        renderer=temp/'verified-renderer'
        for n in NAMES:
            copy_verified(args.renderer,n,renderer/n,inputs['renderer'][n])
        (renderer/'manifest.json').write_text(json_text(inputs['renderer']),encoding='utf8')
        env={**env_defaults(),'XIAOZI_ARCH_RENDER_ASSETS':str(renderer),
             'XIAOZI_ARCH_CLIENT_OUT':str(plugin/'lib/client.js')}
        run(['node','build-client.mjs'],snap,env)
        run(['node','build-client.mjs','--check'],snap,env)
        (plugin/'lib/client.js').chmod(0o644)
        toolchain=native_build(snap,temp,plugin,inputs['headers'],args)
        graph=native_closure(plugin,scan_own=True)
        host=host_report(args,snap,plugin)
        files=runtime_files(plugin)
        require(set(files)==expect_package(source,policy),'assembled plugin path set differs from payload policy and named inputs')
        archive=staging/ARCHIVE
        stable_tar(plugin,files,archive)
        verify_tar(archive,files)
        receipt={'schema':SCHEMA,'artifactKind':args.artifact_kind,'payloadPolicySha256':source[PAYLOAD_POLICY],
                 'scope':'Mac arm64 internal; excludes OS and DSH; no redistribution grant',
                 'source':{'revision':revision,'tree':tree,'files':source},
                 'version':metadata['version'],
                 'ownedHost':host,'toolchain':toolchain,'inputs':inputs,'files':files,
                 'archive':{'sha256':sha(archive),'bytes':archive.stat().st_size},
                 'logicalPluginBytes':sum(n['bytes'] for n in files.values()),
                 'nativeClosure':graph,'tests':{'source':trials,'native':{'cargoTest':'passed','flags':'--offline --locked --features ears --bins'}},
                 'hostPlatform':{'macOS':platform.mac_ver()[0],'machine':platform.machine(),
                                 'node':capture(['node','--version'],snap),'python':platform.python_version()}}
        data=json_text(receipt)
        require(not PRIVATE_PATH.search(data.encode()),'local path in release receipt')
        (staging/RECEIPT).write_text(data,encoding='utf8')
        if out.exists():
            raise ValueError('output already exists; refusing replacement')
        staging.rename(out)
    print('INTERNAL',receipt['version'],len(files),'files',receipt['logicalPluginBytes'],'logical B')
    print('receipt SHA-256:',sha(out/RECEIPT))
    print('archive SHA-256:',receipt['archive']['sha256'])

def verify_directory(directory):
    require(directory.is_dir() and not directory.is_symlink(),'invalid candidate directory')
    return directory.resolve(strict=True)

def verify(args):
    # Resolve before Mach-O probes change subprocess cwd to the plugin directory.
    directory=verify_directory(args.directory)
    receipt=safe_path(directory,RECEIPT)
    require(HEX.fullmatch(args.receipt_sha256) and sha(receipt)==args.receipt_sha256,'receipt SHA-256 does not match pinned value')
    r=read_json(receipt)
    require(r['schema'] in (LEGACY_SCHEMA,SCHEMA),'unsupported receipt schema')
    plugin=directory/'plugin'
    require(plugin.is_dir() and not plugin.is_symlink(),'invalid plugin directory')
    metadata=read_json(safe_path(plugin,'package.json'))
    require(metadata.get('version')==r.get('version'),'receipt does not match plugin version')
    kind=r.get('artifactKind')
    for_runtime=getattr(args,'for_runtime',False)
    if r['schema']==SCHEMA:
        validate_kind(metadata,kind)
    if for_runtime:
        require_runtime_kind(r['schema'],kind,metadata,platform.system(),platform.machine())
        require(args.dsh_cli is not None,'runtime eligibility requires a current verified DSH CLI')
    files=runtime_files(plugin)
    require(files==r['files'] and sum(n['bytes'] for n in files.values())==r['logicalPluginBytes'],
            'plugin content or mode drift')
    archive=safe_path(directory,ARCHIVE)
    require(sha(archive)==r['archive']['sha256'] and archive.stat().st_size==r['archive']['bytes'],'archive drift')
    verify_tar(archive,files)
    revision=r['source']['revision']
    require(re.fullmatch(r'[a-f0-9]{40}',revision) and
            git('rev-parse',revision+'^{tree}').decode().strip()==r['source']['tree'],'source revision not available or mismatched')
    source={n[len(PREFIX):]:hashlib.sha256(git('show',revision+':'+n)).hexdigest() for n in tracked(revision)}
    require(source==r['source']['files'],'source input mismatch')
    policy=None
    selected={n for n in source if n.startswith('plugin/')}
    if r['schema']==SCHEMA:
        require(PAYLOAD_POLICY in source and source[PAYLOAD_POLICY]==r.get('payloadPolicySha256'),
                'payload policy fingerprint mismatch')
        policy=json.loads(git('show',revision+':'+PREFIX+PAYLOAD_POLICY).decode('utf8'),object_pairs_hook=strict_obj)
        selected=policy_payload(source,policy)
    require(set(files)==expect_package(source,policy),'release paths mismatch')
    raw_inputs=private_inputs(r['inputs'])
    require(all(files[n]['sha256']==h for n,h in raw_inputs['assets'].items()), 'material mismatch')
    for n in selected:
        require(files[n[len('plugin/'):]]['sha256']==source[n],'source files in payload differ')
    require(r['toolchain']['lockSha256']==source['rust/Cargo.lock'],'Cargo lock does not match source revision')
    require(r['hostPlatform']['machine']=='arm64' and r['toolchain']['target']=='aarch64-apple-darwin','target mismatch')
    tests=r['tests']
    expected_tests={name:sha for name,sha in source.items() if name.startswith('tests/') and name.endswith('-test.mjs')}
    require({name:result['sha256'] for name,result in tests['source'].items() if result['exitCode']==0}==expected_tests
            and tests['native']['cargoTest']=='passed','source test inputs/results mismatch')
    host=r['ownedHost']
    if args.require_host_proof or for_runtime:
        require(host['test']=='passed-synthetic-isolated' and host.get('signature')=='verified' and
                host.get('testSha256')==source['tests/mac-signed-real.mjs'],'no isolated DSH host test receipt')
    if args.dsh_cli is not None:
        identity=identify_host(args.dsh_cli)
        require(all(host.get(n)==v for n,v in identity.items()),'DSH host does not match receipt')
    if platform.system()=='Darwin' and platform.machine()=='arm64':
        require(native_closure(plugin,scan_own=True)==r['nativeClosure'],'native closure differs from receipt')
    print('PASS pinned receipt, source snapshot, full plugin, archive, lock and test identities; host:',host['test'])
    if for_runtime:
        print('PASS classified Mac internal runtime eligibility only (not approval to install or redistribute)')
    else:
        print('Artifact integrity only; runtime eligibility not assessed')

def main():
    p=argparse.ArgumentParser(description=__doc__)
    sub=p.add_subparsers(dest='command',required=True)
    sub.add_parser('source-check')
    b=sub.add_parser('build')
    for arg in ('assets','renderer','sherpa-include','ort-include','input-manifest','out'):
        b.add_argument('--'+arg,type=Path,required=True)
    b.add_argument('--dsh-cli',type=Path)
    b.add_argument('--prove-host',action='store_true')
    b.add_argument('--artifact-kind',choices=ARTIFACT_KINDS,default='internal-candidate')
    b.add_argument('--internal-only',action='store_true',required=True)
    v=sub.add_parser('verify')
    v.add_argument('directory',type=Path)
    v.add_argument('--receipt-sha256',required=True)
    v.add_argument('--dsh-cli',type=Path)
    v.add_argument('--require-host-proof',action='store_true')
    v.add_argument('--for-runtime',action='store_true',help='check internal runtime eligibility; never install')
    a=p.parse_args()
    if a.command=='source-check':
        with TemporaryDirectory(prefix='xiaozi-source-check-') as d:
            snap=Path(d)
            snapshot(snap,None)
            tests=source_checks(snap)
        print('PASS asset-free source checks:',len(tests),'test files and reproducible renderer')
    elif a.command=='build':
        build(a)
    else:
        verify(a)

if __name__=='__main__':
    try:
        main()
    except (OSError, ValueError, KeyError, TypeError, subprocess.SubprocessError) as e:
        msg=PRIVATE_PATH.sub(b'<local-path>',str(e).encode()).decode()
        raise SystemExit(msg)
