"""Directional layout, source rights and rebuild behavior for model sheets."""
import json
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch

import numpy as np
from PIL import Image

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / 'scripts'))
import from_model  # noqa: E402
from sprite_actions import choose_action  # noqa: E402
from types import SimpleNamespace  # noqa: E402


class ModelSheet(unittest.TestCase):
    def test_action_names_and_bones_do_not_confuse_jump_idle_for_idle(self):
        def action(name, bone):
            return SimpleNamespace(name=name, fcurves=[SimpleNamespace(data_path=f'pose.bones["{bone}"].location')])
        jump, idle, walk = action('Jump_Idle', 'root'), action('Idle_A', 'root'), action('Walking_A', 'root')
        self.assertIs(choose_action([], [jump, idle], 'idle', {'root'}), idle)
        self.assertIs(choose_action([], [walk], 'walk', {'root'}), walk)
        exact = action('Walk_A', 'root')
        self.assertIs(choose_action([], [walk, exact], 'walk', {'root'}), exact)
        self.assertIsNone(choose_action([], [jump], 'idle', {'root'}))
        self.assertIsNone(choose_action([], [idle], 'idle', {'other'}))

    def test_refuses_symlinked_output_sidecar(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            target = root / 'target'
            target.write_text('safe')
            output = root / 'sheet.png'
            Path(str(output) + '.provenance.json').symlink_to(target)
            with self.assertRaisesRegex(ValueError, 'symlink'):
                from_model.build({'output': str(output)})
            self.assertEqual(target.read_text(), 'safe')

    def test_revoked_rights_remove_old_image_even_if_the_preset_is_missing(self):
        with tempfile.TemporaryDirectory() as tmp:
            output = Path(tmp) / 'old.png'
            output.write_bytes(b'old image')
            Path(str(output) + '.provenance.json').write_text(json.dumps({'rights': {'uses': ['style-reference']}}))
            job = {'output': str(output), 'inputs': [], 'preset': str(Path(tmp) / 'missing.json'),
                   'provenance': {'rights': {'uses': ['in-game']}}}
            with patch.object(from_model.subprocess, 'check_output', return_value='Blender 4.3'):
                with self.assertRaises(OSError):
                    from_model.build(job)
            self.assertFalse(output.exists())

    def test_shared_finish_keeps_unchanged_pixels_consistent(self):
        from pixel_preview import pixelate_c
        from pixel_finish_c import PRESET, load_preset
        first = np.zeros((32, 32, 4), dtype=np.uint8)
        first[..., :3] = [110, 90, 70]
        first[..., 3] = 255
        second = first.copy()
        second[:, :16, :3] = [220, 180, 140]
        albedo = np.full((32, 32, 3), [150, 120, 90], dtype=np.uint8)
        depth = np.full((32, 32), 30000, dtype=np.uint16)
        result = pixelate_c([first, second], [albedo, albedo], [depth, depth], load_preset(PRESET, None))
        self.assertTrue(np.array_equal(result[0][4, 6], result[1][4, 6]))

    def test_layout_is_rows_of_directions_and_columns_of_frames(self):
        frames = [np.full((2, 3, 4), n, dtype=np.uint8) for n in range(6)]
        sheet = from_model.assemble(frames, ['S', 'N'], 3)
        self.assertEqual(sheet.shape, (4, 9, 4))
        self.assertEqual(sheet[0, ::3, 0].tolist(), [0, 1, 2])
        self.assertEqual(sheet[2, ::3, 0].tolist(), [3, 4, 5])
        with self.assertRaises(ValueError):
            from_model.assemble(frames[:-1], ['S', 'N'], 3)

    def test_cache_rebuilds_when_preset_or_output_changes_and_carries_rights(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            model, preset = root / 'model.glb', root / 'preset.json'
            model.write_bytes(b'model')
            preset.write_text((ROOT / 'presets/finish-c.json').read_text())
            provenance = {'source_pack': 't1:restricted@1', 'rights': {'uses': ['in-game']}}
            output = root / 'output' / 'idle.png'
            job = {'model': str(model), 'inputs': [str(model)], 'preset': str(preset), 'output': str(output),
                   'provenance': provenance, 'license': 'test', 'ai_generated': False, 'animation': 'idle',
                   'animation_source': None, 'dirs': 2, 'frames': 2}
            calls = []

            def render(command, **kwargs):
                calls.append(command)
                path = Path(command[command.index('--') + 1])
                (path / 'models.jsonl').write_text(json.dumps({'frames': [1, 2], 'action': 'Idle', 'cell': 2}) + '\n')
                (path / 'render.json').write_text(json.dumps({'blender': '4.3', 'ref_height': 0.78, 'scale': 0.8}))
                pixels = Image.fromarray(np.full((8, 8, 4), 255, dtype=np.uint8))
                for direction in ('S', 'N'):
                    for index in range(2):
                        for prefix in ('raw', 'alb', 'depth'):
                            image = path / f'{prefix}_model_{direction}_{index}.png'
                            pixels.save(image)
                            Path(str(image) + '.provenance.json').write_text(json.dumps(provenance))
                return SimpleNamespace(returncode=0)

            def finish(raw, alb, depth, preset, ss):
                return [frame[::ss, ::ss] for frame in raw]

            with patch.object(from_model.subprocess, 'check_output', return_value='Blender 4.3'), \
                 patch.object(from_model.subprocess, 'run', side_effect=render), \
                 patch.object(from_model, 'pixelate_c', side_effect=finish):
                self.assertEqual(from_model.build(job), 'built')
                self.assertEqual(from_model.build(job), 'unchanged')
                self.assertEqual(len(calls), 1)
                self.assertEqual(json.loads(Path(str(output) + '.provenance.json').read_text()), provenance)
                metadata = json.loads(output.with_suffix('.json').read_text())
                self.assertEqual(metadata['frame_size'], [2, 2])
                self.assertEqual(metadata['variant'], 'C4')
                self.assertEqual(metadata['blender_version'], '4.3')
                self.assertEqual(metadata['source_pack'], provenance['source_pack'])
                self.assertEqual(metadata['rights'], provenance['rights'])
                preset.write_text(preset.read_text() + ' ')
                self.assertEqual(from_model.build(job), 'built')
                output.write_bytes(b'tampered')
                self.assertEqual(from_model.build(job), 'built')
                self.assertEqual(len(calls), 3)
                old = output.read_bytes()
                preset.write_text(preset.read_text() + ' ')
                with patch.object(from_model.subprocess, 'run', side_effect=RuntimeError('render failed')):
                    with self.assertRaisesRegex(RuntimeError, 'render failed'):
                        from_model.build(job)
                self.assertEqual(output.read_bytes(), old)

                def changed_during_render(command, **kwargs):
                    result = render(command, **kwargs)
                    preset.write_text(preset.read_text() + ' ')
                    return result
                with patch.object(from_model.subprocess, 'run', side_effect=changed_during_render):
                    with self.assertRaisesRegex(ValueError, 'changed during rendering'):
                        from_model.build(job)
                self.assertEqual(output.read_bytes(), old)


if __name__ == '__main__':
    unittest.main()
