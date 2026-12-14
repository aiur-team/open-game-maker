"""Replay the approved Stone A12 round 103 render (core #1010, captured in #1044).

Usage: replay.py <inputs-dir> <out-dir>
<inputs-dir> holds source-hull.obj, tan-face-labels.txt and gray-face-shades.txt (hash-checked by
`gm sprite-forge rerun`). Writes rebuild_N/E/S/W.png into <out-dir>: the round's captured rig, settings and
finishing (shadow alpha 165), unchanged.
"""
import os
import subprocess
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent.parent / 'scripts'))
from finish import finish  # noqa: E402
import spritemetrics as sm  # noqa: E402
from PIL import Image  # noqa: E402

SETTINGS = ['samples=8', 'smooth=4', 'ramp_mid=0.43614', 'ramp_hi=0.79634', 'shadow_az=80', 'shadow_elev=78']


def main():
    inputs, out = (Path(arg).resolve() for arg in sys.argv[1:3])
    env = dict(os.environ, SPRITE_OBJ=str(inputs / 'source-hull.obj'),
               SPRITE_FACE_LABELS=str(inputs / 'tan-face-labels.txt'),
               SPRITE_GRAY_SHADES=str(inputs / 'gray-face-shades.txt'))
    subprocess.run(['blender', '-b', '--factory-startup', '--disable-autoexec', '--threads', '2',
                    '--python-exit-code', '1', '--python', str(HERE / 'rig.py'), '--', 'hull', str(out), *SETTINGS],
                   check=True, env=env, stdout=subprocess.DEVNULL)
    for view in 'NESW':
        Image.fromarray(finish(sm.load(str(out / f'hull_{view}.png')), 165)).save(out / f'rebuild_{view}.png')


if __name__ == '__main__':
    main()
