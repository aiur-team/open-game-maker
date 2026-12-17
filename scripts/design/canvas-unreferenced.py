#!/usr/bin/env python3
"""Count project files and list assets without a canvas source reference."""

import argparse
import json
import sys
from html import unescape
from pathlib import Path
from urllib.parse import unquote


sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "docs/design/ux-canvas/tools"))
from canvas_registry import read_canvas

ASSET_DIRS = {"assets", "previews", "prod"}
MEDIA_SUFFIXES = {
    ".avif", ".gif", ".ico", ".jpeg", ".jpg", ".png", ".svg", ".webp",
    ".aac", ".flac", ".m4a", ".mp3", ".ogg", ".opus", ".wav",
    ".mov", ".mp4", ".webm", ".otf", ".ttf", ".woff", ".woff2",
}


def is_source(path):
    name = path.name.lower()
    return name in {"canvas.json", "canvas-meta.json"} or name.endswith((".dc.html", ".css", ".js"))


def check_export(project):
    try:
        if (project / "canvas-meta.json").exists():
            canvas = read_canvas(project)
        else:
            canvas = json.loads((project / "canvas.json").read_text(encoding="utf-8"))
        boards = canvas["boards"]
    except (OSError, UnicodeError, ValueError, KeyError, TypeError) as error:
        raise ValueError(f"expected a valid canvas registry or canvas.json in {project}: {error}") from error
    if not isinstance(boards, dict):
        raise ValueError("expected artboards in the canvas boards object")
    missing = sorted(board for board in boards if not (project / board).is_file())
    if missing:
        raise ValueError(f"incomplete canvas export, missing artboards: {', '.join(missing)}")
    return canvas


def scan(project, canvas):
    files = sorted(path.relative_to(project) for path in project.rglob("*") if path.is_file())
    source = "\n".join(
        (project / path).read_text(encoding="utf-8") for path in files if is_source(path)
    )
    # Keep literal references as well as HTML entities and percent-encoded URLs.
    source += "\n" + json.dumps(canvas, ensure_ascii=False)
    references = (source + "\n" + unquote(unescape(source))).casefold()
    unreferenced = []
    for path in files:
        is_asset = path.parts[0] in ASSET_DIRS or path.suffix.lower() in MEDIA_SUFFIXES
        if not is_asset or is_source(path):
            continue
        names = (path.as_posix(), path.name, path.stem)
        if not any(name.casefold() in references for name in names):
            unreferenced.append(path.as_posix())
    return len(files), unreferenced


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("project_dir", type=Path)
    args = parser.parse_args()
    if not args.project_dir.is_dir():
        parser.error(f"project directory does not exist: {args.project_dir}")
    try:
        canvas = check_export(args.project_dir)
    except ValueError as error:
        parser.error(str(error))

    count, unreferenced = scan(args.project_dir, canvas)
    print(f"{count} own files")
    print(f"{len(unreferenced)} unreferenced assets")
    for path in unreferenced:
        print(path)


if __name__ == "__main__":
    main()
