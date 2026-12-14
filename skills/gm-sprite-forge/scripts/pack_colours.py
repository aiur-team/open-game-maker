"""Pack colours (#1195): move a finished rebuild's colours onto the pack original's, keeping finish C's hard bands.

Usage: pack_colours.py <in-dir> <out-dir> --refs <pack original.png> [...] [--materials 5]

A mesh whose texture came out in the wrong colours (the TRELLIS goblin: tan skin and a red shirt where the pack's goblin
is green and brown) keeps its shape and shading but takes the pack's palette. Kevin approved this step on the TRELLIS
stills round (2026-12-10): goblin and tree in pack colours, the orc in its own colours (already close).

1. Materials: k-means of the opaque pixels in Lab (L* weighted 0.5), over every PNG in <in-dir> and, separately, over
   the pack originals. Characters use 5, a tree 3.
2. Pairs: each rebuild material is paired with the original's material of the nearest pixel share (and lightness), by
   minimum-cost assignment.
3. Colour: one a*b* shift per material, to its partner's centroid, then L* histogram-matched to the originals. One
   shift per material keeps the hard shade bands; a per-channel histogram match (tools/lab.py in the round) smeared
   hue across bands.
Alpha is untouched. Every PNG in <in-dir> is written to <out-dir> under the same name.
"""
from __future__ import annotations

import argparse
from pathlib import Path

import numpy as np
from PIL import Image
from scipy.cluster.vq import kmeans2
from scipy.optimize import linear_sum_assignment
from skimage.color import lab2rgb, rgb2lab
from skimage.exposure import match_histograms

OPAQUE = 128


def _features(lab: np.ndarray) -> np.ndarray:
    return np.c_[lab[:, 0] * 0.5, lab[:, 1], lab[:, 2]]


def opaque_lab(images: list[np.ndarray]) -> np.ndarray:
    px = np.concatenate([image.reshape(-1, 4) for image in images])
    return rgb2lab(px[px[:, 3] > OPAQUE][:, :3][None] / 255)[0]


def materials(lab: np.ndarray, k: int):
    """k-means centres (feature space), pixel share and Lab centroid of each material."""
    centres, labels = kmeans2(_features(lab), k, seed=7, minit='++')
    share = np.bincount(labels, minlength=k) / len(labels)
    centroid = np.array([lab[labels == i].mean(0) if (labels == i).any() else lab.mean(0) for i in range(k)])
    return centres, share, centroid


def pack_colours(images: list[np.ndarray], refs: list[np.ndarray], k: int = 5) -> list[np.ndarray]:
    """RGBA uint8 frames of one rebuild -> the same frames in the pack originals' colours."""
    original = opaque_lab(refs)
    _, share_o, centroid_o = materials(original, k)
    centres, share, centroid = materials(opaque_lab(images), k)
    cost = np.abs(share[:, None] - share_o[None]) * 100 + np.abs(centroid[:, None, 0] - centroid_o[None, :, 0]) * 0.5
    rows, cols = linear_sum_assignment(cost)
    shift = np.zeros((k, 2))
    for i, j in zip(rows, cols):
        shift[i] = centroid_o[j, 1:] - centroid[i, 1:]
    out = []
    for image in images:
        a = image.copy()
        mask = a[..., 3] > OPAQUE
        if mask.any():
            lab = rgb2lab(a[..., :3][mask][None] / 255)[0]
            labels = np.argmin(((_features(lab)[:, None] - centres[None]) ** 2).sum(-1), 1)
            lab[:, 1:] += shift[labels]
            lab[:, 0] = match_histograms(lab[:, 0], original[:, 0])
            a[..., :3][mask] = (lab2rgb(lab[None])[0] * 255).round().clip(0, 255)
        out.append(a)
    return out


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.split('\n\n')[0])
    parser.add_argument('src', type=Path, help='folder of the rebuild PNGs (one model, all directions)')
    parser.add_argument('dst', type=Path)
    parser.add_argument('--refs', type=Path, nargs='+', required=True, help='pack original sprites of the same asset')
    parser.add_argument('--materials', type=int, default=5, help='colour groups (characters 5, a tree 3)')
    args = parser.parse_args(argv)
    files = sorted(args.src.glob('*.png'))
    if not files:
        parser.error(f'no PNGs in {args.src}')
    load = lambda path: np.asarray(Image.open(path).convert('RGBA'))  # noqa: E731
    frames = pack_colours([load(f) for f in files], [load(r) for r in args.refs], args.materials)
    args.dst.mkdir(parents=True, exist_ok=True)
    for path, frame in zip(files, frames):
        Image.fromarray(frame).save(args.dst / path.name)
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
