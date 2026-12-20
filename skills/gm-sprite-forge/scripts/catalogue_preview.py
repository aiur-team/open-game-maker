"""Fit a still to projected mesh vertices, independently of gameplay or sprite scale."""
import math
from pathlib import Path
import re


def preview_path(directory, name):
    if not re.fullmatch(r'[A-Za-z0-9_-]+', name):
        raise ValueError(f'invalid preview name: {name!r}')
    return Path(directory) / (name + '.png')


def complete_png(path):
    """An interrupted write cannot count as a finished preview on resume."""
    try:
        with path.open('rb') as file:
            if file.read(8) != b'\x89PNG\r\n\x1a\n':
                return False
            file.seek(-12, 2)
            return file.read() == b'\x00\x00\x00\x00IEND\xaeB`\x82'
    except OSError:
        return False


def frame_preview(points):
    if not points:
        raise ValueError('no visible mesh')
    minimum = [min(p[i] for p in points) for i in range(3)]
    maximum = [max(p[i] for p in points) for i in range(3)]
    if not all(math.isfinite(v) for v in minimum + maximum):
        raise ValueError('non-finite mesh bounds')
    span = max(maximum[i] - minimum[i] for i in range(2))
    if span <= 0:
        raise ValueError('empty projected mesh bounds')
    location = [(minimum[i] + maximum[i]) / 2 for i in range(2)]
    distance = max(span, maximum[2] - minimum[2])
    return (*location, maximum[2] + distance), span * 1.20, distance * 3
