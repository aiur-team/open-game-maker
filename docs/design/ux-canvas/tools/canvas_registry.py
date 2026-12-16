#!/usr/bin/env python3
"""Import, assemble, and validate the per-board canvas registry."""

import argparse
import fcntl
import json
import math
import os
import re
import signal
import stat
import sys
import tempfile
import threading
from bisect import bisect_left
from contextlib import contextmanager
from pathlib import Path

DEFAULT = Path(__file__).resolve().parent.parent / "project"
BOARD_ID = re.compile(r"^[A-Za-z0-9][A-Za-z0-9_.-]*\.dc\.html$")
RANK = re.compile(r"^-?(0|[1-9][0-9]*)$")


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

    def finite_float(value):
        number = float(value)
        if not math.isfinite(number):
            invalid_number(value)
        return number

    return json.loads(text, object_pairs_hook=_unique_object, parse_constant=invalid_number, parse_float=finite_float)


def read_json(path):
    return parse_canvas(path.read_bytes().decode("utf-8"))


def valid_number(value):
    if not isinstance(value, (int, float)) or isinstance(value, bool):
        return False
    try:
        return math.isfinite(value)
    except OverflowError:
        return False


def validate_id(identifier):
    if not isinstance(identifier, str) or not BOARD_ID.fullmatch(identifier) or len(identifier.encode("utf-8")) > 250:
        raise ValueError(f"invalid board id: {identifier!r}")


def validate_board(identifier, board):
    validate_id(identifier)
    if not isinstance(board, dict) or any(not valid_number(board.get(key)) for key in ("x", "y", "w", "h")):
        raise ValueError(f"{identifier}: board must have numeric x, y, w and h")
    if not isinstance(board.get("title"), str) or not board["title"]:
        raise ValueError(f"{identifier}: board must have a title")
    if board.get("page") is not None and not isinstance(board["page"], str):
        raise ValueError(f"{identifier}: board page must be a string or null")
    if board["w"] <= 0 or board["h"] <= 0:
        raise ValueError(f"{identifier}: board dimensions must be positive")


def validate_meta(meta):
    if not isinstance(meta, dict) or not isinstance(meta.get("v"), int) or isinstance(meta.get("v"), bool):
        raise ValueError("canvas metadata must have an integer version")
    pages, notes = meta.get("pages"), meta.get("notes")
    if not isinstance(pages, list) or not isinstance(notes, dict):
        raise ValueError("canvas metadata must include pages and notes")
    ids = []
    for page in pages:
        if not isinstance(page, dict) or not isinstance(page.get("id"), str) or not isinstance(page.get("name"), str):
            raise ValueError("canvas pages must have string ids and names")
        ids.append(page["id"])
    if len(ids) != len(set(ids)):
        raise ValueError("duplicate canvas page id")
    return set(ids)


def validate_canvas(canvas):
    if not isinstance(canvas, dict) or not isinstance(canvas.get("boards"), dict):
        raise ValueError("expected a canvas object with a boards object")
    pages = validate_meta(canvas)
    order = canvas.get("order")
    if not isinstance(order, list) or any(not isinstance(item, str) for item in order):
        raise ValueError("expected an order array of board ids")
    if len(order) != len(set(order)):
        raise ValueError("duplicate id in canvas order")
    for identifier, board in canvas["boards"].items():
        validate_board(identifier, board)
        if board.get("page") is not None and board["page"] not in pages:
            raise ValueError(f"{identifier}: unknown page {board['page']!r}")
    if any(identifier not in canvas["boards"] for identifier in order):
        raise ValueError("canvas order references a missing board")


def rank_value(value):
    if isinstance(value, int) and not isinstance(value, bool):
        return (value,)
    if isinstance(value, list) and value and all(isinstance(item, str) and RANK.fullmatch(item) for item in value):
        return tuple(int(item) for item in value)
    raise ValueError("order must be an integer, a nonempty list of integer strings, or null")


@contextmanager
def registry_lock(project, exclusive=False, create=False):
    directory = Path(project).parent / "boards"
    if create:
        directory.mkdir(parents=True, exist_ok=True)
    descriptor = os.open(directory, os.O_RDONLY)
    try:
        fcntl.flock(descriptor, fcntl.LOCK_EX if exclusive else fcntl.LOCK_SH)
        yield
    finally:
        fcntl.flock(descriptor, fcntl.LOCK_UN)
        os.close(descriptor)


def reject_shared_registry(project, scan=False):
    project = Path(project)
    root = project.parent

    def reject(path):
        raise ValueError(
            f"stray single-file registry: {path}; move it outside the canvas directory and run "
            "python3 docs/design/ux-canvas/tools/canvas_registry.py --import <canvas-file>"
        )

    for path in (root / "canvas.json", project / "canvas.json"):
        if path.exists() or path.is_symlink():
            reject(path)
    if scan:
        for path in root.rglob("*.json"):
            if path.is_relative_to(root / "boards"):
                continue
            try:
                candidate = json.loads(path.read_text(encoding="utf-8"))
            except (UnicodeError, ValueError):
                if path.name != "canvas-meta.json" and any(word in path.stem.lower() for word in ("canvas", "registry")):
                    reject(path)
                continue
            if isinstance(candidate, dict) and "boards" in candidate:
                reject(path)


def read_records(project):
    project = Path(project)
    reject_shared_registry(project)
    meta = read_json(project / "canvas-meta.json")
    if not isinstance(meta, dict) or "boards" in meta or "order" in meta:
        raise ValueError("canvas-meta.json must be an object without boards or order")
    validate_meta(meta)
    directory = project.parent / "boards"
    records, paths, ranks = {}, {}, set()
    for path in sorted(directory.iterdir()):
        if path.name == ".gitkeep" and not path.is_symlink() and path.is_file() and path.read_bytes() == b"":
            continue
        if path.is_symlink() or not path.is_file() or not path.name.endswith(".json"):
            raise ValueError(f"unexpected board registry entry: {path}")
        record = read_json(path)
        if not isinstance(record, dict) or set(record) != {"id", "order", "board"}:
            raise ValueError(f"malformed board file: {path}")
        identifier = record["id"]
        validate_board(identifier, record["board"])
        if identifier in records:
            raise ValueError(f"duplicate board id: {identifier}")
        if record["order"] is not None:
            rank = rank_value(record["order"])
            if rank in ranks:
                raise ValueError(f"duplicate board order rank: {record['order']}")
            ranks.add(rank)
        records[identifier], paths[identifier] = record, path
    for identifier, path in paths.items():
        if path.name != identifier + ".json":
            raise ValueError(f"{path}: filename does not match id {identifier}")
    return meta, records


def assemble_canvas(meta, records):
    canvas = dict(meta)
    canvas["boards"] = {identifier: records[identifier]["board"] for identifier in sorted(records)}
    canvas["order"] = sorted(
        (identifier for identifier, record in records.items() if record["order"] is not None),
        key=lambda identifier: rank_value(records[identifier]["order"]),
    )
    validate_canvas(canvas)
    return canvas


def read_canvas(project):
    with registry_lock(project):
        return assemble_canvas(*read_records(project))


def json_text(value):
    text = json.dumps(value, ensure_ascii=False, indent=2, allow_nan=False) + "\n"
    return text.encode("utf-8", errors="backslashreplace")


def same_json(left, right):
    try:
        a, b = parse_canvas(left.decode("utf-8")), parse_canvas(right.decode("utf-8"))
        return json.dumps(a, sort_keys=True, ensure_ascii=True) == json.dumps(b, sort_keys=True, ensure_ascii=True)
    except (UnicodeError, ValueError, TypeError):
        return False


def defer_signals():
    if threading.current_thread() is not threading.main_thread():
        return {}
    return {sig: signal.signal(sig, signal.SIG_IGN) for sig in (signal.SIGINT, signal.SIGTERM, signal.SIGHUP)}


def restore_signals(previous):
    for sig, handler in previous.items():
        signal.signal(sig, handler)


def write_files(items, expected=None):
    previous_termination = {}
    if threading.current_thread() is threading.main_thread():
        def terminate(signum, _frame):
            raise InterruptedError(f"registry write interrupted by {signal.Signals(signum).name}")
        previous_termination = {sig: signal.signal(sig, terminate) for sig in (signal.SIGTERM, signal.SIGHUP)}
    prepared, applied, retain = [], [], set()
    deferred = None
    try:
        for path, data in items:
            if path.is_symlink():
                raise ValueError(f"refusing to overwrite symlink: {path}")
            previous = path.read_bytes() if path.exists() else None
            if expected is not None and previous != expected.get(path):
                raise ValueError(f"registry file changed during import: {path}")
            if previous == data or (previous is not None and path.suffix == ".json" and same_json(previous, data)):
                continue
            path.parent.mkdir(parents=True, exist_ok=True)
            mode = stat.S_IMODE(path.stat().st_mode) if previous is not None else 0o644
            entry = {"path": path, "stage": None, "backup": None, "previous": previous, "data": data}
            prepared.append(entry)
            for field, content in (("stage", data), ("backup", previous)):
                if content is None:
                    continue
                previous_mask = signal.pthread_sigmask(signal.SIG_BLOCK, {signal.SIGINT, signal.SIGTERM, signal.SIGHUP})
                try:
                    with tempfile.NamedTemporaryFile(dir=path.parent, prefix=".canvas-stage.", delete=False) as out:
                        entry[field] = Path(out.name)
                        os.fchmod(out.fileno(), mode)
                        out.write(content)
                finally:
                    signal.pthread_sigmask(signal.SIG_SETMASK, previous_mask)
        for entry in prepared:
            path = entry["path"]
            if path.is_symlink() or (path.read_bytes() if path.exists() else None) != entry["previous"]:
                raise ValueError(f"registry file changed during import: {path}")
            applied.append(entry)
            os.replace(entry["stage"], path)
    except BaseException as error:
        deferred = defer_signals()
        failures = []
        for entry in reversed(applied):
            try:
                path = entry["path"]
                current = path.read_bytes() if path.exists() and not path.is_symlink() else None
                if path.is_symlink() or current not in (entry["previous"], entry["data"]):
                    raise OSError("file changed during rollback")
                if entry["backup"] is None:
                    path.unlink(missing_ok=True)
                else:
                    os.replace(entry["backup"], path)
            except OSError as failure:
                if entry["backup"] is not None:
                    retain.add(entry["backup"])
                failures.append(f"{entry['path']}: {failure}; backup: {entry['backup']}")
        if failures:
            raise RuntimeError("registry rollback failed: " + "; ".join(failures)) from error
        raise
    finally:
        if deferred is None:
            deferred = defer_signals()
        error = sys.exc_info()[1]
        cleanup = []
        try:
            for entry in prepared:
                for field in ("stage", "backup"):
                    if entry[field] is not None and entry[field] not in retain:
                        try:
                            entry[field].unlink(missing_ok=True)
                        except OSError as failure:
                            cleanup.append(f"{entry[field]}: {failure}")
        finally:
            restore_signals(deferred)
            restore_signals(previous_termination)
        if cleanup:
            status = str(error) if error else "registry write committed"
            raise RuntimeError(f"{status}; cleanup failed: {'; '.join(cleanup)}") from error


def between(left, right, identifier):
    if left is None and right is None:
        prefix = (0,)
    elif left is None:
        prefix = (right[0] - 1,)
    elif right is None:
        prefix = (left[0] + 1,)
    else:
        index = 0
        while index < len(left) and index < len(right) and left[index] == right[index]:
            index += 1
        if index == len(left):
            prefix = left + (right[index] - 1,)
        elif right[index] - left[index] > 1:
            prefix = left[:index] + ((left[index] + right[index]) // 2,)
        else:
            prefix = left + (0,)
    return prefix + (int.from_bytes(identifier.encode("utf-8"), "big"),)


def assign_order(order, records):
    existing = [identifier for identifier in order if identifier in records and records[identifier]["order"] is not None]
    tails, tail_indices, predecessors = [], [], []
    for index, identifier in enumerate(existing):
        rank = rank_value(records[identifier]["order"])
        position = bisect_left(tails, rank)
        predecessors.append(tail_indices[position - 1] if position else None)
        if position == len(tails):
            tails.append(rank)
            tail_indices.append(index)
        else:
            tails[position], tail_indices[position] = rank, index
    stable = set()
    index = tail_indices[-1] if tail_indices else None
    while index is not None:
        stable.add(existing[index])
        index = predecessors[index]
    ranks = {identifier: rank_value(records[identifier]["order"]) for identifier in stable}
    for sequence in ([identifier for identifier in order if identifier in records], order):
        anchors = [-1] + [index for index, identifier in enumerate(sequence) if identifier in ranks] + [len(sequence)]
        for left, right in zip(anchors, anchors[1:]):
            low = ranks[sequence[left]] if left >= 0 else None
            high = ranks[sequence[right]] if right < len(sequence) else None
            for index in range(left + 1, right):
                identifier = sequence[index]
                low = between(low, high, identifier)
                ranks[identifier] = low
    return ranks


def encode_rank(rank):
    if rank is None:
        return None
    return rank[0] if len(rank) == 1 else [str(part) for part in rank]


def check_artboards(project, canvas):
    missing = [identifier for identifier in canvas["boards"] if not (project / identifier).is_file()]
    if missing:
        raise ValueError(f"missing artboards: {', '.join(missing)}")


def write_canvas(project, canvas, expected=None):
    project = Path(project)
    with registry_lock(project, exclusive=True, create=True):
        _write_canvas(project, canvas, expected)


def _write_canvas(project, canvas, expected):
    reject_shared_registry(project)
    validate_canvas(canvas)
    check_artboards(project, canvas)
    metadata_path = project / "canvas-meta.json"
    meta = {key: value for key, value in canvas.items() if key not in ("boards", "order")}
    if metadata_path.exists():
        snapshot_paths = [metadata_path, *(project.parent / "boards").iterdir()]
        snapshot = {path: path.read_bytes() for path in snapshot_paths if path.is_file() and not path.is_symlink()}
        old_meta, records = read_records(project)
        if expected is not None and not same_json(json_text(assemble_canvas(old_meta, records)), json_text(expected)):
            raise ValueError("registry changed while building the prototype; retry")
        missing = set(records) - set(canvas["boards"])
        missing_fields = set(old_meta) - set(meta)
        missing_pages = {page["id"] for page in old_meta["pages"]} - {page["id"] for page in meta["pages"]}
        missing_notes = set(old_meta["notes"]) - set(meta["notes"])
        if missing or missing_fields or missing_pages or missing_notes:
            raise ValueError("import would remove existing boards, metadata fields, pages, or notes")
    else:
        directory = project.parent / "boards"
        if directory.exists() and any(directory.iterdir()):
            raise ValueError(f"board files already exist without {metadata_path}")
        records = {}
        snapshot = {}
    ranks = assign_order(canvas["order"], records)
    planned = [(metadata_path, json_text(meta)), (project.parent / "boards" / ".gitkeep", b"")]
    for identifier, board in canvas["boards"].items():
        rank = ranks.get(identifier)
        old = records.get(identifier, {}).get("order")
        stored_rank = old if old is not None and rank is not None and rank_value(old) == rank else encode_rank(rank)
        record = {"id": identifier, "order": stored_rank, "board": board}
        planned.append((project.parent / "boards" / (identifier + ".json"), json_text(record)))
    (project.parent / "boards").mkdir(parents=True, exist_ok=True)
    write_files(planned, expected=snapshot)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument("--check", action="store_true")
    mode.add_argument("--import", dest="source", type=Path)
    mode.add_argument("--export", dest="output")
    mode.add_argument("--rank-after", metavar="BOARD_ID")
    parser.add_argument("--board-id", help="new board id for --rank-after")
    parser.add_argument("--project", type=Path, default=DEFAULT)
    args = parser.parse_args()
    try:
        if args.check:
            reject_shared_registry(args.project, scan=True)
        if args.source:
            write_canvas(args.project, read_json(args.source))
        elif args.rank_after:
            validate_id(args.board_id)
            with registry_lock(args.project):
                meta, records = read_records(args.project)
                canvas = assemble_canvas(meta, records)
                if args.board_id in records or (args.rank_after != "@start" and args.rank_after not in canvas["order"]):
                    raise ValueError("new board id must be unique and the anchor must be ordered (or @start)")
                order = canvas["order"][:]
                position = 0 if args.rank_after == "@start" else order.index(args.rank_after) + 1
                order.insert(position, args.board_id)
                print(json.dumps(encode_rank(assign_order(order, records)[args.board_id])))
        else:
            canvas = read_canvas(args.project)
            check_artboards(args.project, canvas)
            if args.output == "-":
                sys.stdout.buffer.write(json_text(canvas))
            elif args.output:
                output = Path(args.output)
                target = output.resolve()
                if target.is_relative_to(args.project.parent.resolve()):
                    raise ValueError("export canvas.json outside the canvas directory")
                write_files([(output, json_text(canvas))])
    except (OSError, UnicodeError, ValueError, TypeError, OverflowError, RuntimeError) as error:
        print(f"canvas registry: {error}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
