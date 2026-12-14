"""Replay the approved Knight Walk round 74 sheet (core #1012, captured in #1044).

Usage: replay.py <inputs-dir> <out-dir>
<inputs-dir> holds blockout-v62.blend (hash-checked by `gm sprite-forge rerun`; it links no libraries or
images). Writes sheet.png (8 directions x 15 frames, 64 px cells, frames 0-29, 1 sample) into <out-dir>: the
round's captured camera rig and per-frame finishing, unchanged.
"""
import os
import subprocess
import sys
import tempfile
from pathlib import Path

import numpy as np
from PIL import Image

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent.parent / 'scripts'))
from finish import finish  # noqa: E402

CELL = 64


def main():
    inputs, out = (Path(arg).resolve() for arg in sys.argv[1:3])
    env = dict(os.environ, SPRITE_BLEND=str(inputs / 'blockout-v62.blend'))
    with tempfile.TemporaryDirectory(prefix='sprite-forge-', dir=out) as temp:
        subprocess.run(['blender', '-b', '--factory-startup', '--disable-autoexec', '--threads', '2',
                        '--python-exit-code', '1', '--python', str(HERE / 'rig.py'), '--', 'blend', temp, 'sheet=1',
                        f'cell={CELL}', 'frame_start=0', 'frame_end=29', 'samples=1'],
                       check=True, env=env, stdout=subprocess.DEVNULL)
        sheet = np.zeros((8 * CELL, 15 * CELL, 4), dtype=np.uint8)
        for row in range(8):
            for col in range(15):
                pixels = finish(np.asarray(Image.open(Path(temp) / f'frame_{row}_{col}.png').convert('RGBA')))
                if pixels.shape != (CELL, CELL, 4):
                    raise ValueError(f'wrong frame size at row {row}, column {col}')
                sheet[row * CELL:(row + 1) * CELL, col * CELL:(col + 1) * CELL] = pixels
    Image.fromarray(sheet).save(out / 'sheet.png')


if __name__ == '__main__':
    main()
