import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from sidekick_preview_jobs import preview_jobs  # noqa: E402


class SidekickPreviewJobsTest(unittest.TestCase):
    def test_recipe_palette_and_unconfigured_part(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            for name in ('SK_A.fbx', 'SK_B.fbx', 'SK_C.fbx'):
                (root / name).touch()
            (root / 'Fighter01.sk').write_text('Parts:\n- Name: SK_A\n  PartType: Head\n')
            (root / 'Fighter02.sk').write_text('Parts:\n- Name: SK_A\n- Name: SK_B\n')
            result = preview_jobs(root, {'fighter01': '/one.png', 'fighter02': '/two.png'})
            jobs = {job['name']: job['texture'] for job in result['models']}
            self.assertEqual(jobs, {'sk_a': '/one.png', 'sk_b': '/two.png', 'sk_c': None})

    def test_duplicate_names_cannot_overwrite_preview(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            (root / 'parts').mkdir()
            (root / 'SK_A.fbx').touch()
            (root / 'parts' / 'sk_a.fbx').touch()
            with self.assertRaisesRegex(ValueError, 'duplicate preview name'):
                preview_jobs(root, {})


if __name__ == '__main__':
    unittest.main()
