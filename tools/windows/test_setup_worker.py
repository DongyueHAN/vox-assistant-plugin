#!/usr/bin/env python3
import hashlib, importlib.util, pathlib, tempfile, unittest
from pathlib import Path
BASE=Path(__file__).resolve().parent
def load(name,file):
    spec=importlib.util.spec_from_file_location(name,BASE/file)
    m=importlib.util.module_from_spec(spec);spec.loader.exec_module(m);return m
inp=load('worker_inputs','setup-worker-inputs.py')
rel=load('worker_src','setup-worker-source-release.py')
class WorkerBuild(unittest.TestCase):
    def test_lock(self):
        rows=inp.locked_crates()
        self.assertEqual(len(rows),16);self.assertEqual(len(set(r[0] for r in rows)),16)
        for n,u,h,b in rows: self.assertRegex(h,'^[a-f0-9]{64}$');self.assertTrue(u.startswith('https://static.crates.io/'))
    def test_sdk(self):
        self.assertEqual(sum(x[3] for x in inp.SDK_PINS),95837430)
        self.assertEqual(len(inp.SDK_PINS),2)
    def test_owner(self):
        with tempfile.TemporaryDirectory() as d:
            p=Path(d);(p/'existing.txt').write_text('keep',encoding='utf8')
            with self.assertRaises(ValueError):inp.owner(p,True)
            self.assertEqual((p/'existing.txt').read_text(encoding='utf8'),'keep')
    def test_wrong_hash(self):
        with tempfile.TemporaryDirectory() as d:
            p=Path(d)/'bad';p.write_bytes(b'bad')
            with self.assertRaises(ValueError):inp.verify(p,('bad','https://example.invalid','a'*64,3))
    def test_offline_missing(self):
        with tempfile.TemporaryDirectory() as d:
            p=Path(d)/'missing-root'
            with self.assertRaises(ValueError):inp.owner(p,False)
            self.assertFalse(p.exists())
    def test_source_files_whitelist(self):
        self.assertEqual(len(rel.x.SOURCE_FILES),11)
        self.assertTrue(all(not f.endswith(('.exe','.dll','.onnx','.wav')) for f in rel.BUILD_FILES+rel.x.SOURCE_FILES))
if __name__=='__main__':unittest.main()
