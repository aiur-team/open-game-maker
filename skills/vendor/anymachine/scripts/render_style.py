"""Screen-space style measurements for transparent renders at the same game scale."""

import argparse
import json
import sys
from pathlib import Path

import numpy as np
from PIL import Image
from scipy import ndimage

# Use the same foreground, colour, and lighting measurements as the sprite rebuild scorer.
sys.path.insert(0, str(Path(__file__).resolve().parents[3] / 'gm-sprite-forge' / 'scripts'))
import spritemetrics as sm  # noqa: E402
from score import palette_distance  # noqa: E402

MIN_SCORES = {
    'palette': 68,
    'outline': 60,
    'texture_density': 35,
    'shading_bands': 50,
    'silhouette': 55,
}
DETAIL_CONTRAST = 8
DETAIL_NEIGHBORHOOD = 7
MIN_DIRECTIONAL_VARIATION = 0.09
MIN_DETAIL_DENSITY = 0.005
MIN_DETAIL_COVERAGE = 0.10


def read_render(path, canvas):
    with Image.open(path) as image:
        if image.format != 'PNG' or image.n_frames != 1:
            raise ValueError(f'{path}: expected a still PNG on a transparent canvas')
        if canvas is not None and image.size != canvas:
            raise ValueError(f'{path}: canvas {image.size} differs from {canvas}')
        pixels = np.asarray(image.convert('RGBA'))
    mask = sm.mask(pixels)
    touches_border = mask[[0, -1], :].any() or mask[:, [0, -1]].any()
    if touches_border or not (pixels[..., 3] == 0).any():
        raise ValueError(f'{path}: expected an uncropped subject surrounded by transparent pixels')
    if (mask & ~sm.edge(mask)).sum() < 9:
        raise ValueError(f'{path}: subject has too few opaque interior pixels to score')
    return pixels


def surface_detail(pixels, interior):
    """Measure colour steps with variation in more than one direction.

    The local gradient tensor distinguishes detail from straight facet boundaries
    and shading bands. Excluding the rim keeps outlines out of the measurement.
    """
    rgb = pixels[..., :3].astype(np.float32)
    dy, dx = np.gradient(rgb, axis=(0, 1))
    gradient_interior = ndimage.binary_erosion(interior)
    dx *= gradient_interior[..., None]
    dy *= gradient_interior[..., None]
    xx = ndimage.uniform_filter((dx * dx).sum(axis=-1), size=5)
    yy = ndimage.uniform_filter((dy * dy).sum(axis=-1), size=5)
    xy = ndimage.uniform_filter((dx * dy).sum(axis=-1), size=5)
    multidirectional = xx * yy - xy * xy > MIN_DIRECTIONAL_VARIATION * (xx + yy) ** 2
    contrast = np.maximum(np.abs(dx), np.abs(dy)).max(axis=-1)
    detail = interior & multidirectional & (contrast >= DETAIL_CONTRAST)
    nearby = ndimage.maximum_filter(detail, size=DETAIL_NEIGHBORHOOD)
    return float(detail[interior].mean()), float(nearby[interior].mean())


def measure(pixels):
    mask = sm.mask(pixels)
    rim = sm.edge(mask)
    density, coverage = surface_detail(pixels, mask & ~rim)
    left, top, right, bottom = sm.bbox(mask)
    width, height = right - left, bottom - top
    area = int(mask.sum())
    return {
        'rim_luminance_ratio': sm.outline_stats(pixels)['rim_to_interior_lum'],
        'detail_density': density,
        'detail_coverage': coverage,
        'luminance_bands': sm.luminance_bands(pixels),
        'aspect_ratio': width / height,
        'silhouette_fill': area / (width * height),
        'silhouette_compactness': int(rim.sum()) / area ** 0.5,
    }


def ratio_similarity(first, second):
    """1 for equal values, tending to 0 as either value grows relative to the other."""
    return min(first, second) / max(first, second) if first or second else 1


def compare(candidate, reference, colour_distance):
    def similarity(metric):
        return ratio_similarity(candidate[metric], reference[metric])

    flat = candidate['detail_density'] < MIN_DETAIL_DENSITY or candidate['detail_coverage'] < MIN_DETAIL_COVERAGE
    scores = {
        # RGB distance is on 0–441. A passing palette can differ by at most 32 RGB units on average.
        'palette': max(0, 1 - colour_distance / 100),
        'outline': similarity('rim_luminance_ratio'),
        'texture_density': 0 if flat else min(similarity('detail_density'), similarity('detail_coverage')),
        'shading_bands': similarity('luminance_bands'),
        # A new piece may be longer or taller than the originals. Compare shape and loosen the aspect ratio check.
        'silhouette': min(similarity('aspect_ratio') ** 0.5, similarity('silhouette_fill'),
                          similarity('silhouette_compactness')),
    }
    percent = {name: score * 100 for name, score in scores.items()}
    return {
        'scores': {name: round(score, 2) for name, score in percent.items()},
        'failures': [name for name, score in percent.items() if score < MIN_SCORES[name]],
        'flat_surface': flat,
    }


def report(candidate_path, reference_paths):
    pixels = read_render(candidate_path, None)
    canvas = (pixels.shape[1], pixels.shape[0])
    candidate = measure(pixels)
    comparisons = []
    for path in reference_paths:
        original = read_render(path, canvas)
        reference = measure(original)
        distance = palette_distance(pixels, original)
        comparisons.append({
            'reference': str(path),
            'reference_measurements': reference,
            'palette_rgb_distance': distance,
            **compare(candidate, reference, distance),
        })
    best = max(range(len(comparisons)), key=lambda index: (
        -len(comparisons[index]['failures']), sum(comparisons[index]['scores'].values()),
    ))
    return {
        'candidate': str(candidate_path),
        'candidate_measurements': candidate,
        'minimum_scores': MIN_SCORES,
        'comparisons': comparisons,
        'best_reference': best,
        'passed': not comparisons[best]['failures'],
    }


def run(argv):
    parser = argparse.ArgumentParser(
        usage='%(prog)s --render [--json] candidate.png reference.png [reference.png ...]',
    )
    parser.add_argument('--json', action='store_true', help='write scores, thresholds and measurements as JSON')
    parser.add_argument('candidate', type=Path)
    parser.add_argument('references', type=Path, nargs='+')
    args = parser.parse_args(argv)
    try:
        result = report(args.candidate, args.references)
    except (OSError, ValueError, Image.DecompressionBombError) as error:
        parser.error(str(error))
    if args.json:
        print(json.dumps(result, indent=2))
    else:
        for comparison in result['comparisons']:
            status = 'FAIL' if comparison['failures'] else 'PASS'
            print(f"{status} {result['candidate']} vs {comparison['reference']}")
            for name, score in comparison['scores'].items():
                passed = name not in comparison['failures']
                print(f"  {name}: {score:.2f}/100 (minimum {MIN_SCORES[name]}) {'ok' if passed else 'FAIL'}")
            if comparison['flat_surface']:
                print('  Surface detail is too sparse at game scale.')
        best = result['comparisons'][result['best_reference']]
        print(f"{'PASS' if result['passed'] else 'FAIL'} best pack original: {best['reference']}")
    return 0 if result['passed'] else 1
