"""Unity material resolution uses package GUIDs and avoids non-color maps."""
import io
import sys
import tarfile
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import unity_materials


class UnityMaterialsTest(unittest.TestCase):
    def test_slots_resolve_by_guid_and_name_fallback(self):
        with tempfile.TemporaryDirectory() as tmp:
            version = Path(tmp)
            root = version / 'extracted' / 'Bundle' / 'Art'
            root.mkdir(parents=True)
            (version / 'originals').mkdir()
            color = root / 'T_Stone_color.png'
            color.write_bytes(b'image')
            (root / 'M_Stone.mat').write_text('''m_Name: M_Stone
m_TexEnvs:
- _BaseColorMap:
    m_Texture: {fileID: 2800000, guid: abc123, type: 3}
''')
            fallback = root / 'T_Fallback_color.png'
            fallback.write_bytes(b'image')
            with tarfile.open(version / 'originals' / 'pack.unitypackage', 'w:gz') as archive:
                data = b'Assets/Art/T_Stone_color.png'
                entry = tarfile.TarInfo('abc123/pathname')
                entry.size = len(data)
                archive.addfile(entry, io.BytesIO(data))
            bindings = unity_materials.build_map(version / 'extracted')
            self.assertEqual(bindings['stone'], str(color))
            self.assertEqual(bindings['fallback'], str(fallback))

    def test_priority_and_excluded_detail_fallback(self):
        paths = {'a': Path('T_detail_color.png'), 'b': Path('T_wall_albedo.png')}
        text = '''- _Detail:
    m_Texture: {fileID: 2800000, guid: a, type: 3}
- _Other:
    m_Texture: {fileID: 2800000, guid: b, type: 3}
'''
        self.assertEqual(unity_materials.texture_slot(text, paths), paths['b'])
        self.assertEqual(unity_materials.texture_slot(text.replace('_Detail:', '_BaseMap:'), paths), paths['a'])

if __name__ == '__main__':
    unittest.main()
