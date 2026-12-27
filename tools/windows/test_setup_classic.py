#!/usr/bin/env python3
import importlib.util,io,tarfile,tempfile,unittest,zipfile
from pathlib import Path
s=importlib.util.spec_from_file_location('extract',Path(__file__).with_name('setup-classic-extract.py'))
m=importlib.util.module_from_spec(s);s.loader.exec_module(m)
class Extraction(unittest.TestCase):
    def test_zip_traversal(self):
        with tempfile.TemporaryDirectory() as d:
            p=Path(d);z=p/'bad.zip'
            with zipfile.ZipFile(z,'w') as a:a.writestr('../bad',b'hi')
            with self.assertRaises(ValueError):m.extract_zip(z,p/'out',{'good':('good',3)})
            self.assertFalse((p/'bad').exists())
    def test_zip_extra_exact(self):
        with tempfile.TemporaryDirectory() as d:
            p=Path(d);z=p/'bad.zip'
            with zipfile.ZipFile(z,'w') as a:a.writestr('unexpected',b'hi')
            with self.assertRaises(ValueError):m.extract_zip(z,p/'out',{'good':('good',3)},exact=True)
    def test_tar_traversal(self):
        with tempfile.TemporaryDirectory() as d:
            p=Path(d);t=p/'bad.tar.bz2'
            with tarfile.open(t,'w:bz2') as a:
                r=tarfile.TarInfo('../bad');r.size=2;a.addfile(r,io.BytesIO(b'hi'))
            with self.assertRaises(ValueError):m.extract_tar(t,p/'out',{'good':('good',3)})
            self.assertFalse((p/'bad').exists())
    def test_tar_symlink(self):
        with tempfile.TemporaryDirectory() as d:
            p=Path(d);t=p/'bad.tar.bz2'
            with tarfile.open(t,'w:bz2') as a:
                r=tarfile.TarInfo('good');r.type=tarfile.SYMTYPE;r.linkname='../bad';a.addfile(r)
            with self.assertRaises(ValueError):m.extract_tar(t,p/'out',{'good':('good',3)})
    def test_archive_bound(self):
        with tempfile.TemporaryDirectory() as d:
            p=Path(d);z=p/'bad.zip'
            with zipfile.ZipFile(z,'w') as a:a.writestr('good',b'12345')
            with self.assertRaises(ValueError):m.extract_zip(z,p/'out',{'good':('good',3)})
    def test_selective(self):
        with tempfile.TemporaryDirectory() as d:
            p=Path(d);t=p/'good.tar.bz2'
            with tarfile.open(t,'w:bz2') as a:
                for name in ['good','!v/Mr serious']:
                    r=tarfile.TarInfo(name);r.size=2;a.addfile(r,io.BytesIO(b'hi'))
            m.extract_tar(t,p/'out',{'good':('value',2)})
            self.assertEqual((p/'out/value').read_bytes(),b'hi')
            self.assertEqual([x.name for x in (p/'out').iterdir()],['value'])
if __name__=='__main__':unittest.main()
