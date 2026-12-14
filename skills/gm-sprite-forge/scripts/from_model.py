"""Render and pack a model using the reviewed preview rig and finish."""
import fcntl
import hashlib
from importlib.metadata import version as package_version
import json
import os
from pathlib import Path
import subprocess
import sys
import sysconfig
import tempfile

import numpy as np
from PIL import Image
from pixel_preview import pixelate_c
from pixel_finish_c import load_preset, needs_ssi
from sprite_sheet import cache_matches, pack_rgba

HERE = Path(__file__).resolve().parent
RIG = HERE / 'pixel_preview_rig.py'
DIRECTIONS = ['S', 'SW', 'W', 'NW', 'N', 'NE', 'E', 'SE']


def digest(path):
    return hashlib.sha256(Path(path).read_bytes()).hexdigest()


def cache_key(job):
    files = job['inputs'] + [job['preset'], str(RIG), __file__, str(HERE / 'pixel_preview.py'),
                             str(HERE / 'pixel_finish_c.py'), str(HERE / 'spritemetrics.py'), str(HERE / 'pixel_scale.py'),
                             str(HERE / 'finish.py'), str(HERE / 'pixel_finish.py'), str(HERE / 'sprite_actions.py'),
                             str(HERE / 'sprite_sheet.py')]
    version = subprocess.check_output(['blender', '--version'], text=True).splitlines()[0]
    facts = {'job': {key: value for key, value in job.items() if key != 'job_file'}, 'files': {str(p): digest(p) for p in files},
             'blender': version, 'python': sys.version,
             'packages': {name: package_version(name) for name in ('numpy', 'Pillow', 'scipy', 'scikit-image')}}
    return hashlib.sha256(json.dumps(facts, sort_keys=True).encode()).hexdigest()


def assemble(frames, dirs, count):
    if not frames:
        raise ValueError('incorrect number of rendered frames')
    h, w = frames[0].shape[:2]
    if any(frame.shape != (h, w, 4) for frame in frames):
        raise ValueError('rendered frames have inconsistent sizes')
    data = pack_rgba([frame.tobytes() for frame in frames], w, h, len(dirs), count)
    return np.frombuffer(data, dtype=np.uint8).reshape(len(dirs) * h, count * w, 4)



def validate_rights(job):
    if job.get('rights_check'):
        check = job['rights_check']
        try:
            subprocess.run([check['node'], check['script'], job['job_file']], check=True)
        except (OSError, subprocess.CalledProcessError):
            output = Path(job['output'])
            output.unlink(missing_ok=True)
            output.with_suffix('.json').unlink(missing_ok=True)
            raise


def build(job):
    output = Path(job['output'])
    output.parent.mkdir(parents=True, exist_ok=True)
    lock_path = str(output) + '.lock'
    descriptor = os.open(lock_path, os.O_CREAT | os.O_RDWR | os.O_NOFOLLOW, 0o600)
    with os.fdopen(descriptor, 'a') as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        for path in (output, output.with_suffix('.json'), Path(str(output) + '.provenance.json')):
            if path.is_symlink():
                raise ValueError(f'refusing symlink output: {path}')
        return build_locked(job)


def build_locked(job):
    output = Path(job['output'])
    metadata = output.with_suffix('.json')
    provenance = Path(str(output) + '.provenance.json')
    try:
        rights_changed = json.loads(provenance.read_text()) != job['provenance']
    except (OSError, ValueError):
        rights_changed = True
    if rights_changed:
        output.unlink(missing_ok=True)
        metadata.unlink(missing_ok=True)
    for path, expected in job.get('expected_hashes', {}).items():
        if digest(path) != expected:
            raise ValueError('source changed since validation; retry')
    key = cache_key(job)
    preset = load_preset(Path(job['preset']), job.get('variant'))
    if needs_ssi(preset):
        raise ValueError('this preset needs SSI reference sprites; use the default C4 preset')
    if cache_matches(metadata, provenance, output, key, job['provenance']):
        validate_rights(job)
        return 'unchanged'
    dirs = DIRECTIONS[::8 // job['dirs']]
    with tempfile.TemporaryDirectory(prefix='sprite-from-model-') as temp:
        root = Path(temp)
        jobs = {'models': [{'name': 'model', 'path': job['model']}], 'anim': job.get('animation_source'),
                'sheet': True, 'action': job.get('animation'), 'frames': job['frames'],
                'provenance': job['provenance']}
        (root / 'jobs.json').write_text(json.dumps(jobs))
        env = os.environ | {'PYTHONPATH': sysconfig.get_paths()['purelib']}
        with (root / 'blender.log').open('w') as log:
            result = subprocess.run(['nice', '-n', '10', 'blender', '-b', '--factory-startup', '--python-use-system-env',
                                     '--threads', '2', '--python-exit-code', '1', '--python', str(RIG), '--', str(root),
                                     str(root / 'jobs.json'), 'dirs=' + ','.join(dirs), 'samples=32', 'threads=2',
                                     'ss=4', 'passes=1', f"height_px={job.get('height_px', 43)}",
                                     f"ref_height={job.get('ref_height') or 0}", f"fit={int(bool(job.get('fit')))}"],
                                    env=env, stdout=log, stderr=subprocess.STDOUT)
        if result.returncode:
            raise RuntimeError(f"Blender failed ({result.returncode}): {(root / 'blender.log').read_text()[-4000:]}")
        rec = json.loads((root / 'models.jsonl').read_text().splitlines()[0])
        if rec.get('error'):
            raise ValueError(rec['error'])
        frames = rec['frames']
        if rec['cell'] > 512 or rec['cell'] ** 2 * len(dirs) * len(frames) * 16 > 8_000_000:
            raise ValueError('sheet exceeds the 512 pixel frame or 8 million supersampled pixel limit')
        raw, alb, depth = [], [], []
        for direction in dirs:
            for index in range(len(frames)):
                tail = f'model_{direction}_{index}.png'
                for prefix in ('raw_', 'alb_', 'depth_'):
                    sidecar = root / (prefix + tail + '.provenance.json')
                    if json.loads(sidecar.read_text()) != job['provenance']:
                        raise ValueError(f'wrong render provenance: {sidecar.name}')
                raw.append(np.asarray(Image.open(root / ('raw_' + tail)).convert('RGBA')))
                alb.append(np.asarray(Image.open(root / ('alb_' + tail)).convert('RGB')))
                depth.append(np.asarray(Image.open(root / ('depth_' + tail))))
        pixels = pixelate_c(raw, alb, depth, preset, ss=4)
        sheet = assemble(pixels, dirs, len(frames))
        render = json.loads((root / 'render.json').read_text())
        preset_data = json.loads(Path(job['preset']).read_text())
        result = {'schema': 'ogm.model-sprite/1', 'source_model': job['model'],
                  'source_pack': job['provenance']['source_pack'], 'rights': job['provenance']['rights'],
                  'license': job['license'], 'source_licenses': job.get('source_licenses', [job['license']]), 'ai_generated': job['ai_generated'], 'preset': job['preset'],
                  'preset_sha256': digest(job['preset']),
                  'variant': job.get('variant') or preset_data.get('default_variant', 'defaults'), 'camera': 'pack iso: 60 degrees, yaw 45 degrees',
                  'height_px': job.get('height_px', 43), 'hero_px': job.get('height_px', 43),
                  'ref_height': render['ref_height'], 'ref_height_source': job.get('ref_height_source'),
                  'fit': bool(job.get('fit')), 'scale': render['scale'],
                  'frame_size': [sheet.shape[1] // len(frames), sheet.shape[0] // len(dirs)],
                  'directions': dirs, 'frames': frames, 'animation': rec.get('action'),
                  'tool_version': 'gm-sprite-from-model/1', 'blender_version': render['blender'], 'cache_key': key}
        staged = root / 'sheet.png'
        Path(str(staged) + '.provenance.json').write_text(json.dumps(job['provenance'], indent=2) + '\n')
        Image.fromarray(sheet).save(staged)
        if any(digest(path) != expected for path, expected in job.get('expected_hashes', {}).items()) or cache_key(job) != key:
            raise ValueError('model, preset or tool changed during rendering; retry')
        validate_rights(job)
        result['output_sha256'] = digest(staged)
        # Rights changes removed the old sheet before rendering. With unchanged
        # rights, keep it until an atomic replacement is ready on this filesystem.
        with tempfile.NamedTemporaryFile(dir=output.parent, prefix='.sprite-', suffix='.png', delete=False) as dest:
            staged_output = Path(dest.name)
            Path(str(staged_output) + '.provenance.json').write_text(json.dumps(job['provenance'], indent=2) + '\n')
            dest.write(staged.read_bytes())
        try:
            provenance.write_text(json.dumps(job['provenance'], indent=2) + '\n')
            os.replace(staged_output, output)
            metadata.write_text(json.dumps(result, indent=2) + '\n')
        finally:
            staged_output.unlink(missing_ok=True)
            Path(str(staged_output) + '.provenance.json').unlink(missing_ok=True)
    return 'built'


if __name__ == '__main__':
    job = json.loads(Path(sys.argv[1]).read_text())
    job['job_file'] = str(Path(sys.argv[1]).resolve())
    print(build(job))
