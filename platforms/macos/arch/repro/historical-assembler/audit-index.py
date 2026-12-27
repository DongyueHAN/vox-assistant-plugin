"""Audit only the Git index against an exact source-path allowlist."""
from collections import Counter
from pathlib import Path, PurePosixPath
import json
import re
import subprocess
import unicodedata

ROOT = Path(__file__).resolve().parents[1]
ALLOWLIST = 'scripts/source-paths.json'
BLOCKED = {'runtime', 'dist', 'build', 'node_modules', 'local-path.json', '.dsh', '.cache', 'venv'}
SECRET = re.compile(
    rb'(?i)(?:/[U]sers/[^/\s]{1,64}/|[A-Z]:[\\/]Users[\\/]|/[h]ome/[^/\s]+/|'
    rb'-----BEGIN [A-Z ]*PRIVATE KEY|\b(?:sk-|gh[pousr]_|github_pat_)[a-z0-9_-]{20,}|'
    rb'data:[a]udio/|const bundledWakeClips=\["|https?://[^\s/@]{1,128}@)'
)

def git(*args):
    return subprocess.check_output(['git', '-C', str(ROOT), *args])

def audit(entries, allowed, read_blob):
    bad, normalized = [], set()
    names = Counter(name for mode, oid, stage, name in entries)
    if (not isinstance(allowed, list) or not all(isinstance(n, str) for n in allowed)
            or sorted(allowed) != allowed or len(set(allowed)) != len(allowed)):
        return ['invalid exact path allowlist']
    # Only report the category for unapproved names: filenames can contain private details.
    if names.keys() - set(allowed):
        bad.append('unallowlisted paths: ' + str(len(names.keys() - set(allowed))))
    if set(allowed) - names.keys():
        bad.append('allowlisted paths missing: ' + str(len(set(allowed) - names.keys())))
    for mode, oid, stage, name in entries:
        p = PurePosixPath(name)
        norm = unicodedata.normalize('NFC', name).casefold()
        if (names[name] != 1 or norm in normalized or mode not in ('100644', '100755')
                or stage != '0' or p.is_absolute() or '\\' in name or p.as_posix() != name
                or '..' in p.parts or set(p.parts) & BLOCKED or any(ord(c) < 32 for c in name)):
            bad.append('unsafe, duplicate or unmerged index entry')
            continue
        normalized.add(norm)
        if name not in allowed:
            continue
        data = read_blob(oid)
        if len(data) > 900000 or b'\x00' in data or SECRET.search(data):
            bad.append('unsafe contents at ' + name)
    return bad

def main():
    allowed = json.loads(git('show', ':'+ALLOWLIST).decode())
    entries = []
    for row in git('ls-files', '--stage', '-z').decode().split('\0'):
        if row:
            meta, name = row.split('\t', 1)
            entries.append((*meta.split(), name))
    failures = audit(entries, allowed, lambda oid: git('cat-file', 'blob', oid))
    if failures:
        raise SystemExit('\n'.join(failures))
    print('PASS exact source allowlist:', len(entries), 'tracked files')

if __name__ == '__main__':
    main()
