#!/usr/bin/env python3
"""Check a cut trailer for variety and pace before anyone sees it.

    python3 -I .claude/skills/gm-trailer/scripts/selfcheck.py cut.json review/<ticket>/trailer-landscape.mp4

Reads the cut list (references/cut-list.md) for what each shot shows and the video for what it really does. Fails
(exit 1) when the trailer has too few shots, drags (average or longest shot), leaves an inventory item out, has too
little action, breaks Kevin's arc (premise lines over story shots first, then the key moment, stages that only rise,
and the death with its closing line last; overlays short), has cuts the eye cannot see (two shots that look alike) or
dead frames (a frozen or black stretch).
Listens to the finished file: the song must carry on through every cut, with no jump, other song or gap.
Writes <video>.contact.png, one still from the middle of every shot, to look at before posting.
Needs ffmpeg, ffprobe and node on PATH, and @ogm/gm-verify (as capture.mjs does).
"""
from __future__ import annotations

import argparse
import json
import re
import subprocess
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from assemble import frame_plan, timeline  # noqa: E402
from trailer_music import CutError, check_music, listen, music_plan, music_segments, name_songs  # noqa: E402

DEFAULTS = {
    "min_shots": 12,  # a 25-30 s trailer
    "max_average": 2.5,  # seconds
    "max_shot": 4.0,
    "min_action_share": 0.35,  # of the runtime, shots whose kind is action or boss
    "action_kinds": ["action", "boss"],
    "max_frozen": 0.8,  # seconds without visible change
    "min_cuts_seen": 0.8,  # of planned cuts the scene detector finds
}
# fixed, like gm trailer --check: a premise or closing line, and a feature overlay
LINE_WORDS = 6
FEATURE_WORDS = 2


def arc_failures(shots: list[dict]) -> list[str]:
    """Kevin's arc (2026-12-17, preference trailer-arc): story shots carrying the premise, the key moment, stages
    rising from calm to the hardest, then the player's death under a closing line. Overlays stay short."""
    shots = [s for s in shots if s.get("tags", {}).get("kind") != "choice"]  # a pick belongs to the shot after it
    kinds = [s.get("tags", {}).get("kind", "") for s in shots]
    failures = []
    opening = next((i for i, kind in enumerate(kinds) if kind != "story"), len(kinds))
    if opening == 0:
        failures.append(f"opens on a {kinds[0] or 'untagged'} shot; open on story shots with the premise")
    if "story" in kinds[opening:]:
        failures.append("story shots after gameplay; the premise opens the trailer")
    if opening < len(kinds) and kinds[opening] != "key":
        failures.append(f"the premise leads into a {kinds[opening] or 'untagged'} shot; follow it with the key moment")
    if kinds[-1] != "death":
        failures.append(f"ends on a {kinds[-1] or 'untagged'} shot; end on the player's death and the closing line")
    stages = [s.get("tags", {}).get("stage") for s in shots[opening + 1:-1]]
    unstaged = [s["id"] for s, stage in zip(shots[opening + 1:-1], stages) if type(stage) not in (int, float)]
    if unstaged:
        failures.append(f"shots without a stage number: {', '.join(unstaged)}")
    else:
        drops = [s["id"] for s, a, b in zip(shots[opening + 2:-1], stages, stages[1:]) if b < a]
        if drops:
            failures.append(f"stages fall back at {', '.join(drops)}; rise from the calm first stage to the hardest")
        if len(set(stages)) < 2:
            failures.append("one stage only; show the progression from a calm stage to the hardest")
    for i, (shot, kind) in enumerate(zip(shots, kinds)):
        line = kind == "story" or i == len(shots) - 1
        overlay = (shot.get("overlay") or "").strip()
        if line and not overlay:
            failures.append(f"shot {shot['id']} needs its {'premise' if kind == 'story' else 'closing'} line as an overlay")
        limit = LINE_WORDS if line else FEATURE_WORDS
        if len(overlay.split()) > limit:
            failures.append(f"shot {shot['id']} overlay \"{overlay}\" runs over {limit} words")
    return failures


def repeat_failures(plan: dict) -> list[str]:
    """Kevin, 2026-12-29: "each scene should communicate a clear purpose", and never the same nuke twice while the game
    has many. Every shot names its own purpose; a tag listed in `once` never shows the same value in two shots."""
    failures, purposes = [], {}
    seen = {key: {} for key in plan.get("once", [])}
    for shot in plan["shots"]:
        purpose = " ".join(shot.get("purpose", "").lower().split())
        if not purpose:
            failures.append(f"shot {shot['id']} has no purpose; say what a stranger knows after it, or cut it")
        elif purpose in purposes:
            failures.append(f"shots {purposes[purpose]} and {shot['id']} have the same purpose; keep the better one")
        purposes.setdefault(purpose, shot["id"])
        for key, first in seen.items():
            value = shot.get("tags", {}).get(key)
            for item in value if isinstance(value, list) else [value] if value else []:
                if item in first:
                    failures.append(f"{key} {item} is in shots {first[item]} and {shot['id']}; show another one")
                first.setdefault(item, shot["id"])
    for key, first in seen.items():
        if not first:
            failures.append(f"once lists {key}, but no shot carries that tag")
    return failures


def plan_report(plan: dict) -> tuple[dict, list[str]]:
    """Shot statistics and inventory coverage from the cut list alone."""
    targets = {**DEFAULTS, **plan.get("targets", {})}
    times = timeline(plan)
    frame_plan(plan, times, int(plan.get("fps", 30)))
    lengths = [t["length"] for t in times]
    total = sum(lengths)
    shots = plan["shots"]
    tags = [s.get("tags", {}) for s in shots]
    kinds = [t.get("kind", "") for t in tags]
    action = sum(length for length, kind in zip(lengths, kinds) if kind in targets["action_kinds"])
    shown = {key: set() for key in plan.get("inventory", {})}
    for tag in tags:
        for key in shown:
            value = tag.get(key)
            shown[key].update(value if isinstance(value, list) else [value] if value else [])
    report = {
        "seconds": round(total, 2),
        "shots": len(shots),
        "average": round(total / len(shots), 2),
        "longest": round(max(lengths), 2),
        "action_share": round(action / total, 2),
        "coverage": {key: sorted(shown[key]) for key in shown},
    }
    failures = []
    if len(shots) < targets["min_shots"]:
        failures.append(f"{len(shots)} shots; a trailer this long needs at least {targets['min_shots']}")
    if report["average"] > targets["max_average"]:
        failures.append(f"average shot {report['average']} s drags; keep it under {targets['max_average']} s")
    for shot, length in zip(shots, lengths):
        if length > targets["max_shot"]:
            failures.append(f"shot {shot['id']} runs {length:.2f} s; cut it under {targets['max_shot']} s")
    if report["action_share"] < targets["min_action_share"]:
        failures.append(f"action is {report['action_share']:.0%} of the runtime; give it at least {targets['min_action_share']:.0%}")
    for key, wanted in plan.get("inventory", {}).items():
        missing = [item for item in wanted if item not in shown[key]]
        if missing:
            failures.append(f"inventory {key} never shown: {', '.join(missing)}")
    failures += arc_failures(shots)
    failures += repeat_failures(plan)
    return report, failures


def frozen_spans(log: str) -> list[tuple[float, float]]:
    """(start, duration) of each freezedetect span in an ffmpeg log."""
    starts = [float(x) for x in re.findall(r"freeze_start: ([\d.]+)", log)]
    durations = [float(x) for x in re.findall(r"freeze_duration: ([\d.]+)", log)]
    return list(zip(starts, durations))


def cuts_seen(planned: list[float], detected: list[float], fps: float) -> float:
    """Share of planned cuts with a detected scene change within two frames."""
    if not planned:
        return 1.0
    hit = sum(1 for cut in planned if any(abs(cut - d) <= 2.0 / fps for d in detected))
    return hit / len(planned)


def video_report(video: Path, plan: dict) -> tuple[dict, list[str]]:
    targets = {**DEFAULTS, **plan.get("targets", {})}
    fps = int(plan.get("fps", 30))
    frames = frame_plan(plan, timeline(plan), fps)
    inspection = subprocess.run(
        ["ffmpeg", "-v", "info", "-i", str(video), "-vf",
         f"freezedetect=n=0.002:d={targets['max_frozen']},blackdetect=d=0.2:pix_th=0.06,"
         "select='gt(scene,0.18)',showinfo", "-an", "-f", "null", "-"],
        capture_output=True, text=True)
    if inspection.returncode:
        raise CutError(f"video inspection failed: {inspection.stderr[-500:]}")
    log = inspection.stderr
    frozen = frozen_spans(log)
    black = re.findall(r"black_start:([\d.]+) black_end:([\d.]+)", log)
    detected = [float(x) for x in re.findall(r"pts_time:([\d.]+)", log)]
    # dissolves have no single changed frame, so only hard cuts go to the detector
    planned = [shot["start"] / fps for shot in frames[1:] if not shot["transition"]]
    dissolves = [shot["start"] / fps for shot in frames[1:] if shot["transition"]]
    seen = cuts_seen(planned, detected, fps) if planned else None
    report = {"frozen": frozen, "black": black, "cuts_seen": round(seen, 2) if seen is not None else None,
              "dissolves_to_inspect": dissolves}
    failures = [f"frozen {d:.1f} s at {s:.1f} s (dead air)" for s, d in frozen]
    failures += [f"black from {a} s to {b} s" for a, b in black]
    if seen is not None and seen < targets["min_cuts_seen"]:
        missed = [round(c, 2) for c in planned if not any(abs(c - d) <= 2.0 / fps for d in detected)]
        failures.append(f"only {seen:.0%} of cuts change the picture; shots look alike at {missed}")
    # one still from the middle of every shot, five across
    # after the dissolve, so no still is a blend
    mids = [shot["start"] + shot["transition"] + (shot["length"] - shot["transition"]) // 2 for shot in frames]
    pick = "+".join(f"eq(n\\,{m})" for m in mids)
    rows = (len(mids) + 4) // 5
    sheet = video.with_suffix(".contact.png")
    subprocess.run(["ffmpeg", "-v", "error", "-y", "-i", str(video), "-vf",
                    f"select='{pick}',scale=384:-1,tile=5x{rows}:padding=4", "-frames:v", "1", "-fps_mode", "vfr", str(sheet)],
                   check=True)
    report["contact_sheet"] = str(sheet)
    return report, failures


def main(argv: list[str]) -> int:
    parser = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    parser.add_argument("cut", type=Path)
    parser.add_argument("video", type=Path)
    args = parser.parse_args(argv)
    plan = json.loads(args.cut.read_text())
    try:
        report, failures = plan_report(plan)
        times = timeline(plan)
        fps = int(plan.get("fps", 30))
        duration = round((times[-1]["start"] + times[-1]["length"]) * fps) / fps
        tracks, base = music_plan(plan), args.cut.parent
        segments = music_segments(tracks, duration)
        name_songs(tracks, segments, base, duration)
        music_failures = check_music(args.video, segments)
        music_failures = music_failures or listen(args.video, [base / track["file"] for track in tracks])
        vreport, vfailures = video_report(args.video, plan)
    except (CutError, subprocess.CalledProcessError) as error:
        print(f"FAIL {error}", file=sys.stderr)
        return 1
    report.update(vreport)
    failures += music_failures + vfailures
    print(json.dumps(report, indent=1))
    for failure in failures:
        print(f"FAIL {failure}", file=sys.stderr)
    if not failures:
        print(f"PASS automated checks: {report['shots']} shots, {report['seconds']} s, average {report['average']} s; "
              f"inspect {report['contact_sheet']} and dissolve joins {report['dissolves_to_inspect']}", file=sys.stderr)
    return 1 if failures else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
