"""Sheet layout and provenance cache tests that run without image dependencies."""
import ast
import hashlib
import os
import json
from pathlib import Path
import sys
import tempfile
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'scripts'))
from sprite_sheet import cache_matches, pack_rgba  # noqa: E402
from sprite_actions import choose_action  # noqa: E402
from types import SimpleNamespace  # noqa: E402


class Sheet(unittest.TestCase):
    def test_action_selection_prefers_literal_walk_and_skips_jump_idle(self):
        def action(name):
            return SimpleNamespace(name=name, fcurves=[SimpleNamespace(data_path='pose.bones["root"].location')])
        exact, alias, jump = action('Walk_A'), action('Walking_A'), action('Jump_Idle')
        self.assertIs(choose_action([], [alias, exact], 'walk', {'root'}), exact)
        self.assertIsNone(choose_action([], [jump], 'idle', {'root'}))

    def test_blender_render_passes_have_provenance_before_pixels_are_written(self):
        script = Path(__file__).resolve().parents[1] / 'scripts' / 'pixel_preview_rig.py'
        tree = ast.parse(script.read_text())
        function = next(node for node in tree.body if isinstance(node, ast.FunctionDef) and node.name == 'render_to')
        namespace = {'os': os, 'json': json, 'P': {'passes': 1},
                     'JOBS': {'provenance': {'source_pack': 'restricted', 'rights': {'uses': ['in-game']}}}}
        with tempfile.TemporaryDirectory() as tmp:
            output = Path(tmp) / 'raw_model_S_0.png'
            fo = SimpleNamespace(base_path='')
            scene = SimpleNamespace(render=SimpleNamespace(filepath=''), node_tree=SimpleNamespace(nodes={'passes': fo}),
                                    frame_current=1)
            def render(write_still):
                paths = [output, Path(fo.base_path) / 'alb_0001.png', Path(fo.base_path) / 'depth_0001.png']
                for image in paths:
                    self.assertTrue(Path(str(image) + '.provenance.json').exists())
                    image.write_bytes(b'pixels')
            builtin_open = open
            def checked_open(path, mode='r', *args, **kwargs):
                if mode == 'w' and str(path).endswith('.provenance.json'):
                    self.assertFalse(Path(str(path)[:-len('.provenance.json')]).exists())
                return builtin_open(path, mode, *args, **kwargs)
            namespace['open'] = checked_open
            namespace['bpy'] = SimpleNamespace(ops=SimpleNamespace(render=SimpleNamespace(render=render)))
            exec(compile(ast.Module(body=[function], type_ignores=[]), str(script), 'exec'), namespace)
            namespace['render_to'](scene, str(output))
            for name in ('raw_model_S_0.png', 'alb_model_S_0.png', 'depth_model_S_0.png'):
                self.assertTrue((Path(tmp) / (name + '.provenance.json')).exists())

    def test_layout_has_direction_rows_and_frame_columns(self):
        frames = [bytes([n] * 4) for n in range(6)]
        self.assertEqual(pack_rgba(frames, 1, 1, 2, 3), b''.join(frames))
        with self.assertRaises(ValueError):
            pack_rgba(frames[:-1], 1, 1, 2, 3)

    def test_cache_rejects_changed_input_image_or_rights(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            output, metadata, provenance = root / 'a.png', root / 'a.json', root / 'a.provenance.json'
            output.write_bytes(b'pixels')
            rights = {'rights': {'uses': ['in-game']}}
            provenance.write_text(json.dumps(rights))
            metadata.write_text(json.dumps({'cache_key': 'preset-a', 'output_sha256': hashlib.sha256(b'pixels').hexdigest()}))
            self.assertTrue(cache_matches(metadata, provenance, output, 'preset-a', rights))
            self.assertFalse(cache_matches(metadata, provenance, output, 'preset-b', rights))
            self.assertFalse(cache_matches(metadata, provenance, output, 'preset-a', {'rights': {'uses': []}}))
            output.write_bytes(b'changed')
            self.assertFalse(cache_matches(metadata, provenance, output, 'preset-a', rights))


if __name__ == '__main__':
    unittest.main()
