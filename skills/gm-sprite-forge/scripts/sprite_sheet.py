"""Dependency-free layout and cache checks for rendered RGBA frames."""
import hashlib
import json
from pathlib import Path


def pack_rgba(frames, width, height, rows, columns):
    if not frames or len(frames) != rows * columns or any(len(frame) != width * height * 4 for frame in frames):
        raise ValueError('incorrect number or size of rendered frames')
    output = bytearray(width * columns * height * rows * 4)
    stride = width * columns * 4
    for index, frame in enumerate(frames):
        row, col = divmod(index, columns)
        for y in range(height):
            start = (row * height + y) * stride + col * width * 4
            output[start:start + width * 4] = frame[y * width * 4:(y + 1) * width * 4]
    return bytes(output)


def cache_matches(metadata, provenance, output, key, expected):
    try:
        record = json.loads(Path(metadata).read_text())
        return (record['cache_key'] == key and
                record['output_sha256'] == hashlib.sha256(Path(output).read_bytes()).hexdigest() and
                json.loads(Path(provenance).read_text()) == expected)
    except (OSError, ValueError, KeyError):
        return False
