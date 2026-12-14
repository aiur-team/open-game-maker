"""Render specs for the PC studio: a worker stages one, the Executor runs it.

A worker never reaches the PC (gm-3d ``references/host-renders.md``). It writes a spec, checks it here, and attaches it
to the ticket. The Executor runs ``run`` from the NUC: the job goes over SSH through ``gpu-run`` in chunks, the frames
come back to ``assets-local/review/pack-renders/<id>/``, a sequence becomes an H.264 MP4 that passes the phone gates,
and ``card.json`` records the spec and what came back.

Spec (JSON):

    {
      "version": 1,
      "id": "kaykit-dungeon-turntable",          # slug: output folder and job folder
      "pack": "kaykit-dungeon",
      "engine": "blender",                        # blender | unity | unreal
      "scene": "kaykit/dungeon.blend",            # relative to ~/ogm-render on the PC
      "camera": {"position": [4, -4, 3], "target": [0, 0, 0.8], "lens_mm": 50},   # or "ortho_scale": 6
      "resolution": [1920, 1080],
      "frames": {"start": 1, "end": 120, "fps": 30},
      "render": {"engine": "CYCLES", "samples": 128},   # CYCLES, BLENDER_EEVEE(_NEXT) or BLENDER_WORKBENCH
      "chunk": 40                                  # frames per GPU job, so a PC freeze costs one chunk
    }

Unity specs add ``"method": "Class.Method"``; Unreal specs add ``"sequence"`` and ``"config"`` (Movie Render Queue
asset paths). Both add ``"editor"``, the editor binary relative to ~/ogm-render, and ``scene`` is the project. Their
camera lives in the project, so ``camera`` is optional, and they run as one job. The method or the MRQ config reads the
spec from ``$OGM_RENDER_SPEC`` and must write the spec's frames and resolution as PNGs named ``f_####.png`` into the
folder in ``$OGM_RENDER_OUT``.

Run:

    python3 -I scripts/assets/render_spec.py check spec.json            # workers: exits 1 on a bad spec
    python3 -I scripts/assets/render_spec.py plan spec.json             # print the commands run would execute
    python3 -I scripts/assets/render_spec.py run spec.json [--host user@pc] [--out assets-local/review/pack-renders]

``run`` exits 75 when ``gpu-run`` refuses (low VRAM or a game running): run it again later and finished frames are
kept. Each version of a spec renders into its own job folder (the id plus a hash of the spec), so an edited spec never
reuses old frames. ``run`` fails when a frame is missing, extra, the wrong size or truncated, or the video misses a gate.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import re
import shlex
import shutil
import struct
import subprocess
import sys
from pathlib import Path, PurePosixPath

HOST = "everdred@100.89.62.105"
REMOTE_ROOT = "ogm-render"  # under the PC user's home
ENGINES = {"blender", "unity", "unreal"}
BLENDER_RENDERERS = {"CYCLES", "BLENDER_EEVEE", "BLENDER_EEVEE_NEXT", "BLENDER_WORKBENCH"}
SLUG = re.compile(r"^[a-z0-9][a-z0-9-]{0,63}$")
UNITY_METHOD = re.compile(r"^[A-Za-z_][A-Za-z0-9_.]*\.[A-Za-z_][A-Za-z0-9_]*$")
UNREAL_ASSET = re.compile(r"^/[A-Za-z0-9_][A-Za-z0-9_/.-]*$")
FRAME = re.compile(r"^f_(\d+)\.png$")
RETRY_LATER = 75
SSH_LOST = 255
# A frozen PC must not hang the Executor: fail the connection instead of waiting forever.
SSH_OPTIONS = ["-o", "BatchMode=yes", "-o", "ConnectTimeout=15", "-o", "ServerAliveInterval=30", "-o", "ServerAliveCountMax=4"]
BLENDER_JOB = Path(__file__).with_name("render_spec_blender.py")


def _vector(value: object, size: int) -> bool:
    return isinstance(value, list) and len(value) == size and all(isinstance(v, (int, float)) for v in value)


def _relative(value: object) -> bool:
    if not isinstance(value, str) or not value:
        return False
    path = PurePosixPath(value)
    return not path.is_absolute() and ".." not in path.parts


def check(spec: dict) -> list[str]:
    """Every problem with a spec; an empty list means the Executor can run it."""
    failures = []
    if spec.get("version") != 1:
        failures.append("version must be 1")
    if not isinstance(spec.get("id"), str) or not SLUG.match(spec["id"]):
        failures.append("id must be a lowercase slug (a-z, 0-9, -)")
    if not isinstance(spec.get("pack"), str) or not spec["pack"]:
        failures.append("pack must name the pack id")
    engine = spec.get("engine")
    if engine not in ENGINES:
        failures.append(f"engine must be one of {', '.join(sorted(ENGINES))}")
    if not _relative(spec.get("scene")):
        failures.append("scene must be a path relative to ~/ogm-render, with no '..'")
    resolution = spec.get("resolution")
    if not (_vector(resolution, 2) and all(isinstance(v, int) and 16 <= v <= 8192 for v in resolution)):
        failures.append("resolution must be [width, height] in whole pixels, 16-8192")
    frames = spec.get("frames")
    if not isinstance(frames, dict) or not all(isinstance(frames.get(k), int) for k in ("start", "end", "fps")):
        failures.append("frames needs whole-number start, end and fps")
    elif not 0 <= frames["start"] <= frames["end"] or frames["fps"] <= 0:
        failures.append("frames start must be 0 or more and not after end, and fps must be positive")
    chunk = spec.get("chunk", 40)
    if not isinstance(chunk, int) or chunk < 1:
        failures.append("chunk must be a positive whole number of frames")
    if engine == "blender":
        camera = spec.get("camera")
        if not isinstance(camera, dict) or not (_vector(camera.get("position"), 3) and _vector(camera.get("target"), 3)):
            failures.append("camera needs position and target as [x, y, z] (Blender metres, Z up)")
        elif ("lens_mm" in camera) == ("ortho_scale" in camera):
            failures.append("camera needs exactly one of lens_mm (perspective) or ortho_scale (orthographic)")
        render = spec.get("render") or {}
        if render.get("engine") not in BLENDER_RENDERERS:
            failures.append(f"render.engine must be one of {', '.join(sorted(BLENDER_RENDERERS))}")
        if not isinstance(render.get("samples", 64), int) or render.get("samples", 64) < 1:
            failures.append("render.samples must be a positive whole number")
    if engine in ("unity", "unreal") and not _relative(spec.get("editor")):
        failures.append("a Unity or Unreal spec needs editor: the editor binary relative to ~/ogm-render")
    # Editors re-join argv into one command line, so a quote or space here would smuggle in extra flags.
    if engine == "unity" and not (isinstance(spec.get("method"), str) and UNITY_METHOD.match(spec["method"])):
        failures.append("a Unity spec needs method as Namespace.Class.Method (letters, digits, _ and . only)")
    if engine == "unreal":
        for key in ("sequence", "config"):
            if not isinstance(spec.get(key), str) or not UNREAL_ASSET.match(spec[key]):
                failures.append(f"an Unreal spec needs {key} as a /Game/... asset path (letters, digits, _ . / -)")
    return failures


def chunks(spec: dict) -> list[tuple[int, int]]:
    """Inclusive frame ranges, one GPU job each. Unity and Unreal render in one job."""
    start, end = spec["frames"]["start"], spec["frames"]["end"]
    if spec["engine"] != "blender":
        return [(start, end)]
    size = spec.get("chunk", 40)
    return [(first, min(first + size - 1, end)) for first in range(start, end + 1, size)]


def spec_digest(spec: dict) -> str:
    return hashlib.sha256(json.dumps(spec, sort_keys=True).encode("utf-8")).hexdigest()[:12]


def remote_paths(spec: dict) -> dict:
    job = f"{REMOTE_ROOT}/jobs/{spec['id']}-{spec_digest(spec)}"
    return {"job": job, "spec": f"{job}/spec.json", "script": f"{job}/{BLENDER_JOB.name}", "frames": f"{job}/frames"}


def job_command(spec: dict, start: int, end: int) -> str:
    """The shell command the PC runs for one chunk, through the gpu-run guard. Paths are relative to the PC home."""
    paths = remote_paths(spec)
    scene = shlex.quote(f"{REMOTE_ROOT}/{spec['scene']}")
    if spec["engine"] == "blender":
        args = ["blender", "-b", scene, "--python-exit-code", "1", "--python", paths["script"]]
        args += ["--", paths["spec"], paths["frames"], str(start), str(end)]
    else:
        editor = shlex.quote(f"{REMOTE_ROOT}/{spec['editor']}")
        if spec["engine"] == "unity":
            args = [editor, "-batchmode", "-quit", "-projectPath", scene, "-executeMethod", shlex.quote(spec["method"])]
            args += ["-logFile", "-"]
        else:
            args = [editor, scene, "-game", f"-LevelSequence={shlex.quote(spec['sequence'])}"]
            args += [f"-MoviePipelineConfig={shlex.quote(spec['config'])}", "-RenderOffscreen", "-Unattended", "-log"]
    env = f'OGM_RENDER_SPEC="$HOME/{paths["spec"]}" OGM_RENDER_OUT="$HOME/{paths["frames"]}"'
    return f"mkdir -p {paths['frames']} && {env} ~/.local/bin/gpu-run " + " ".join(args)


def setup_steps(spec: dict, spec_path: str, host: str = HOST) -> list[list[str]]:
    """Make the job folder and copy the spec (and the Blender job script) to it."""
    paths = remote_paths(spec)
    steps = [["ssh", *SSH_OPTIONS, host, f"mkdir -p {paths['frames']}"]]
    steps.append(["scp", "-q", *SSH_OPTIONS, spec_path, f"{host}:{paths['spec']}"])
    if spec["engine"] == "blender":
        steps.append(["scp", "-q", *SSH_OPTIONS, str(BLENDER_JOB), f"{host}:{paths['script']}"])
    return steps


def chunk_steps(spec: dict, host: str = HOST) -> list[tuple[int, int, list[str]]]:
    return [(start, end, ["ssh", *SSH_OPTIONS, host, job_command(spec, start, end)]) for start, end in chunks(spec)]


def _frames_present(host: str, spec: dict) -> set[int]:
    listing = subprocess.run(
        ["ssh", *SSH_OPTIONS, host, f"ls {remote_paths(spec)['frames']} 2>/dev/null; true"],
        capture_output=True,
        text=True,
    )
    if listing.returncode:
        raise RuntimeError(f"cannot list frames on {host} (ssh exit {listing.returncode}): {listing.stderr.strip()}")
    return {int(m.group(1)) for m in (FRAME.match(name) for name in listing.stdout.split()) if m}


def png_facts(blob: bytes) -> tuple[int, int, bool] | None:
    """``(width, height, complete)`` for a PNG, or ``None`` when it is not one. Complete means it ends with IEND."""
    if blob[:8] != b"\x89PNG\r\n\x1a\n" or len(blob) < 24 or blob[12:16] != b"IHDR":
        return None
    width, height = struct.unpack_from(">II", blob, 16)
    return width, height, blob[-12:-8] == b"\x00\x00\x00\x00" and blob[-8:-4] == b"IEND"


def frame_failures(spec: dict, frames: dict[int, bytes]) -> list[str]:
    """Missing, extra, wrong-size and truncated frames against what the spec asked for."""
    start, end = spec["frames"]["start"], spec["frames"]["end"]
    expected = set(range(start, end + 1))
    failures = []
    missing = sorted(expected - frames.keys())
    extra = sorted(frames.keys() - expected)
    if missing:
        failures.append(f"{len(missing)} frame(s) missing, first {missing[0]}")
    if extra:
        failures.append(f"{len(extra)} frame(s) outside {start}-{end}, first {extra[0]}")
    for number in sorted(expected & frames.keys()):
        facts = png_facts(frames[number])
        if facts is None or not facts[2]:
            failures.append(f"frame {number} is not a complete PNG; delete it on the PC and run again")
        elif [facts[0], facts[1]] != spec["resolution"]:
            failures.append(f"frame {number} is {facts[0]}x{facts[1]}, spec asks for {spec['resolution'][0]}x{spec['resolution'][1]}")
    return failures


def video_failures(stream: dict, duration: float, head: bytes, spec: dict, frames: int) -> list[str]:
    """The phone gates (H.264, yuv420p, moov before mdat) plus the size and length the spec asked for."""
    failures = []
    if stream.get("codec_name") != "h264":
        failures.append(f"codec {stream.get('codec_name')}, expected h264")
    if stream.get("pix_fmt") != "yuv420p":
        failures.append(f"pixel format {stream.get('pix_fmt')}, expected yuv420p")
    moov, mdat = head.find(b"moov"), head.find(b"mdat")
    if moov < 0 or (0 <= mdat < moov):
        failures.append("moov does not come before mdat (encode with -movflags +faststart)")
    width, height = (value + value % 2 for value in spec["resolution"])  # yuv420p pads odd sizes by one pixel
    if (stream.get("width"), stream.get("height")) != (width, height):
        failures.append(f"video is {stream.get('width')}x{stream.get('height')}, expected {width}x{height}")
    fps = spec["frames"]["fps"]
    if abs(duration - frames / fps) > 1 / fps:
        failures.append(f"video lasts {duration:.3f} s, expected {frames / fps:.3f} s")
    return failures


def probe(mp4: Path, spec: dict, frames: int) -> dict:
    out = subprocess.run(
        ["ffprobe", "-v", "error", "-select_streams", "v:0", "-show_entries",
         "stream=codec_name,pix_fmt,width,height:format=duration", "-of", "json", str(mp4)],
        capture_output=True, text=True, check=True,
    )
    facts = json.loads(out.stdout)
    stream, duration = facts["streams"][0], float(facts["format"]["duration"])
    head = mp4.read_bytes()[: 1 << 20]
    return {**stream, "duration": duration, "failures": video_failures(stream, duration, head, spec, frames)}


def run(spec_path: Path, spec: dict, host: str, out_root: Path) -> int:
    paths = remote_paths(spec)
    for step in setup_steps(spec, str(spec_path), host):
        subprocess.run(step, check=True)
    done = _frames_present(host, spec)
    for start, end, step in chunk_steps(spec, host):
        if all(frame in done for frame in range(start, end + 1)):
            print(f"chunk {start}-{end}: already rendered")
            continue
        print(f"chunk {start}-{end}: rendering")
        code = subprocess.run(step).returncode
        if code == RETRY_LATER:
            print("gpu-run refused (low VRAM or a game is running): run again later", file=sys.stderr)
            return RETRY_LATER
        if code:
            print(f"chunk {start}-{end} failed with exit {code}", file=sys.stderr)
            return code
    out = out_root / spec["id"]
    shutil.rmtree(out / "frames", ignore_errors=True)  # never mix in frames from an earlier spec
    (out / "frames").mkdir(parents=True)
    subprocess.run(["scp", "-q", "-r", *SSH_OPTIONS, f"{host}:{paths['frames']}/.", str(out / "frames")], check=True)
    files = {int(m.group(1)): path for path in (out / "frames").iterdir() if (m := FRAME.match(path.name))}
    failures = frame_failures(spec, {number: path.read_bytes() for number, path in files.items()})
    card = {"spec": spec, "job": paths["job"], "host": host, "frames": len(files), "failures": failures}
    if len(files) > 1 and not failures:
        mp4 = out / f"{spec['id']}.mp4"
        subprocess.run(
            ["ffmpeg", "-y", "-loglevel", "error", "-framerate", str(spec["frames"]["fps"]), "-pattern_type", "glob",
             "-i", str(out / "frames" / "f_*.png"), "-c:v", "libx264", "-pix_fmt", "yuv420p", "-movflags",
             "+faststart", "-vf", "pad=ceil(iw/2)*2:ceil(ih/2)*2", str(mp4)],
            check=True,
        )
        card["video"] = {"file": mp4.name, **probe(mp4, spec, len(files))}
        failures += card["video"]["failures"]
    (out / "card.json").write_text(json.dumps(card, indent=1) + "\n")
    print(json.dumps(card, indent=1))
    for failure in failures:
        print(f"FAIL {spec['id']}: {failure}", file=sys.stderr)
    return 1 if failures else 0


def main(argv: list[str]) -> int:
    parser = argparse.ArgumentParser(description="Check, plan or run a PC studio render spec.")
    parser.add_argument("action", choices=("check", "plan", "run"))
    parser.add_argument("spec", type=Path)
    parser.add_argument("--host", default=HOST)
    parser.add_argument("--out", type=Path, default=Path("assets-local/review/pack-renders"))
    args = parser.parse_args(argv)
    try:
        spec = json.loads(args.spec.read_text())
    except (OSError, json.JSONDecodeError) as error:
        print(f"FAIL {args.spec}: {error}", file=sys.stderr)
        return 1
    failures = check(spec) if isinstance(spec, dict) else ["the spec must be a JSON object"]
    for failure in failures:
        print(f"FAIL {args.spec}: {failure}", file=sys.stderr)
    if failures:
        return 1
    if args.action == "check":
        print(f"ok: {len(chunks(spec))} job(s), frames {spec['frames']['start']}-{spec['frames']['end']}")
        return 0
    if args.action == "plan":
        for step in setup_steps(spec, str(args.spec), args.host) + [step for *_, step in chunk_steps(spec, args.host)]:
            print(shlex.join(step))
        return 0
    try:
        return run(args.spec, spec, args.host, args.out)
    except (RuntimeError, subprocess.CalledProcessError) as error:
        print(f"FAIL {spec['id']}: {error}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
