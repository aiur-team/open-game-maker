"""Measure a Maps drop round after round while its files still arrive.

usage: $PY -I scripts/py/maps/vtt_rounds.py --expect 15643 [--wait 120] [--workers 4] -- refresh-command [args]

Every round runs the refresh command (it writes the drop's manifest), measures what is new and rebuilds the records. Ends with 0
when all expected files are measured. Stops with 1 and says why when the refresh fails, or when a round measures nothing
new although files are still open: a hidden failure here once left 9,600 files unmeasured for four hours (core #3516).
"""
import argparse
import subprocess
import sys
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import vtt_library as L
import vtt_maps as V


class Stopped(Exception):
    pass


def measured(files) -> int:
    return len({f["drive_id"] for f in files if L.current_facts(f["md5"])})


def rounds(refresh, expect, workers=2, wait=120, sleep=time.sleep):
    """Yields one line per round. Raises Stopped instead of going round without progress."""
    done = measured(L.newest_files(V.ASSETS / "inbox"))
    while True:
        result = subprocess.run(refresh, stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.PIPE, text=True,
                                check=False)
        if result.returncode:
            raise Stopped(f"refresh command failed ({result.returncode}): {result.stderr.strip()[-500:]}")
        files = L.newest_files(V.ASSETS / "inbox")
        problems = L.scan(files, workers)
        built = L.build(files)
        before, done = done, measured(files)
        yield f"measured {done} of {expect}, layouts {built['layouts']}, problems {len(problems)}"
        if done >= expect:
            return
        if done == before:
            raise Stopped(f"no new file measured, {expect - done} still open: {len(files)} listed, "
                          f"{len(problems)} unreadable {problems[:3]}")
        sleep(wait)


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--expect", type=int, required=True, help="Files the drop has in Drive")
    parser.add_argument("--wait", type=float, default=120)
    parser.add_argument("--workers", type=int, default=2)
    parser.add_argument("refresh", nargs="+")
    args = parser.parse_args()
    try:
        for line in rounds(args.refresh, args.expect, args.workers, args.wait):
            print(line, flush=True)
    except Stopped as reason:
        print(f"STOPPED: {reason}", flush=True)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
