#!/usr/bin/env python3
"""Format the canvas manifest without changing board or page order."""

import argparse
import json
import os
import stat
import sys
import tempfile
from pathlib import Path

DEFAULT = Path(__file__).resolve().parent.parent / "project" / "canvas.json"


def _unique_object(pairs):
    result = {}
    for key, value in pairs:
        if key in result:
            raise ValueError(f"duplicate key: {key}")
        result[key] = value
    return result


def parse_canvas(text):
    def invalid_number(value):
        raise ValueError(f"invalid JSON number: {value}")

    return json.loads(text, object_pairs_hook=_unique_object, parse_constant=invalid_number)


def read_canvas(path):
    return parse_canvas(path.read_bytes().decode("utf-8"))


def format_canvas(canvas):
    if not isinstance(canvas, dict) or not isinstance(canvas.get("boards"), dict):
        raise ValueError("expected a canvas object with a boards object")

    def compact(value):
        text = json.dumps(value, ensure_ascii=False, separators=(",", ":"), allow_nan=False)
        return text.encode("utf-8", errors="backslashreplace").decode("utf-8")

    properties = []
    for key, value in canvas.items():
        name = compact(key)
        if key in ("boards", "notes"):
            if not isinstance(value, dict):
                raise ValueError(f"expected {key} to be an object")
            keys = sorted(value) if key == "boards" else value
            entries = [f"    {compact(entry)}: {compact(value[entry])}" for entry in keys]
            body = ",\n".join(entries)
            properties.append(f'  {name}: {{\n{body}\n  }}' if entries else f"  {name}: {{}}")
        elif isinstance(value, list):
            entries = [f"    {compact(entry)}" for entry in value]
            body = ",\n".join(entries)
            properties.append(f'  {name}: [\n{body}\n  ]' if entries else f"  {name}: []")
        else:
            properties.append(f"  {name}: {compact(value)}")
    return "{\n" + ",\n".join(properties) + "\n}\n"


def write_canvas(path, canvas):
    atomic_write(path, format_canvas(canvas))


def atomic_write(path, text):
    path = path.resolve(strict=True)
    data = text.encode("utf-8")
    mode = stat.S_IMODE(path.stat().st_mode)
    name = None
    try:
        with tempfile.NamedTemporaryFile(dir=path.parent, prefix=f".{path.name}.", delete=False) as out:
            name = out.name
            os.fchmod(out.fileno(), mode)
            out.write(data)
        os.replace(name, path)
    finally:
        if name is not None and os.path.exists(name):
            os.unlink(name)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument("--check", action="store_true")
    mode.add_argument("--write", action="store_true")
    parser.add_argument("path", type=Path, nargs="?", default=DEFAULT)
    args = parser.parse_args()
    try:
        actual = args.path.read_bytes().decode("utf-8")
        expected = format_canvas(parse_canvas(actual))
        if args.check and actual != expected:
            print(f"{args.path}: canvas registry format drift; run canvas_registry.py --write", file=sys.stderr)
            return 1
        if args.write and actual != expected:
            atomic_write(args.path, expected)
    except (OSError, UnicodeError, ValueError, TypeError) as error:
        print(f"{args.path}: {error}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
