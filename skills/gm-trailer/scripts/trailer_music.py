"""Prepare the soundtrack and record the source ranges used in the trailer mix."""
from __future__ import annotations

import hashlib
import json
import math
import subprocess
import wave
from pathlib import Path

SAMPLE_RATE = 48000
DUCK = "threshold=0.035:ratio=20:attack=30:release=250:knee=1:link=maximum:detection=peak:mix=0.5"


class CutError(ValueError):
    pass


def is_number(value: object) -> bool:
    return type(value) in (int, float) and math.isfinite(value)


def music_plan(plan: dict) -> list[dict]:
    tracks = plan.get("music")
    if not isinstance(tracks, list) or not 1 <= len(tracks) <= 2:
        raise CutError("use one music track, with at most one planned crossfade")
    for track in tracks:
        if not isinstance(track, dict) or not isinstance(track.get("file"), str) or not track["file"].strip():
            raise CutError("each music track needs a file")
        bpm, beats = track.get("bpm"), track.get("beats")
        if not is_number(bpm) or bpm <= 0 or type(beats) is not int or beats <= 0:
            raise CutError("each music track needs positive bpm and a whole number of beats")
        start, gain = track.get("start", 0), track.get("gain", 1)
        if not is_number(start) or start < 0:
            raise CutError("music start must be a nonnegative number")
        if not is_number(gain) or gain <= 0:
            raise CutError("music gain must be positive")
        phrase = track.get("phrase_beats", 16)
        if type(phrase) is not int or phrase < 2:
            raise CutError("music phrase_beats must be a whole number of at least two beats")
    if "crossfade_beats" in tracks[0]:
        raise CutError("set crossfade_beats on the incoming track")
    if len(tracks) == 2:
        first, second = tracks
        crossfade_beats = second.get("crossfade_beats")
        if not is_number(crossfade_beats) or crossfade_beats < 1:
            raise CutError("music changes require crossfade_beats of at least one beat")
        if first["beats"] % first.get("phrase_beats", 16):
            raise CutError("the music crossfade must start on an outgoing phrase boundary")
        crossfade = crossfade_beats * max(seconds_per_beat(first), seconds_per_beat(second))
        if crossfade >= second["beats"] * seconds_per_beat(second):
            raise CutError("the incoming track must continue beyond the crossfade")
    return tracks


def game_root(base: Path) -> Path | None:
    """The game a cut list belongs to: the nearest folder above it with a manifest."""
    base = base.resolve()
    return next((folder for folder in (base, *base.parents) if (folder / "gm.manifest.json").is_file()), None)


def probe_media(path: Path) -> tuple[bool, float]:
    """Whether a file has a picture (cover art is none), and how long it lasts."""
    probe = subprocess.run(["ffprobe", "-v", "error", "-show_entries",
                            "stream=codec_type:stream_disposition=attached_pic:format=duration", "-of", "json",
                            str(path)], capture_output=True, text=True)
    try:
        found = json.loads(probe.stdout)
        picture = any(stream["codec_type"] == "video" and not stream.get("disposition", {}).get("attached_pic")
                      for stream in found["streams"])
        return picture, float(found["format"]["duration"])
    except (ValueError, KeyError) as error:
        raise CutError(f"{path.name} is not a readable sound file") from error


def name_songs(tracks: list[dict], segments: list[dict], base: Path, duration: float) -> None:
    """Name each song by its sha256, and refuse what is not a complete song of the game or a named library."""
    root = game_root(base)
    for track, segment in zip(tracks, segments):
        path, library = (base / track["file"]).resolve(), track.get("library")
        if library is not None and (not isinstance(library, str) or not library.strip()):
            raise CutError("music library must name where the song comes from")
        own = root and path.is_relative_to(root) and not path.is_relative_to(root / "review")
        if not own and not library:
            raise CutError(f"{path.name} is not one of the game's songs; use the complete song file from the game, "
                           "or name the library it comes from (\"library\")")
        picture, length = probe_media(path)
        if picture:
            raise CutError(f"{path.name} has a picture, so it is a clip; use the song itself")
        if abs(length - duration) <= 0.05:
            raise CutError(f"{path.name} lasts exactly as long as the video, so it is a finished soundtrack; "
                           "use the complete song")
        segment["sha256"] = hashlib.sha256(path.read_bytes()).hexdigest()
        if library:
            segment["library"] = library.strip()


def seconds_per_beat(track: dict) -> float:
    return 60 / track["bpm"]


def music_segments(tracks: list[dict], duration: float) -> list[dict]:
    """Use the same source ranges for the FFmpeg graph and the continuity record."""
    segments = []
    for track in tracks:
        path = Path(track["file"])
        source = path.as_posix()
        if path.is_absolute():
            source = f"{path.name} ({hashlib.sha256(source.encode()).hexdigest()[:12]})"
        segments.append({"source": source,
                         "sourceStart": track.get("start", 0), "bpm": track["bpm"],
                         "phraseBeats": track.get("phrase_beats", 16), "start": 0, "end": duration})
    if len(tracks) == 2:
        first, second = tracks
        start = first["beats"] * seconds_per_beat(first)
        overlap = second["crossfade_beats"] * max(seconds_per_beat(first), seconds_per_beat(second))
        if start + overlap >= duration:
            raise CutError("the incoming track must continue beyond the crossfade at the output frame rate")
        segments[0]["end"] = start + overlap
        segments[1].update(start=start, crossfade=overlap)
    return segments


def render_bed(tracks: list[dict], segments: list[dict], base: Path, out: Path) -> None:
    paths = [(base / track["file"]).resolve() for track in tracks]
    if len(set(paths)) != len(paths):
        raise CutError("a music crossfade needs a different incoming track")
    inputs, filters = [], []
    for i, (track, segment, path) in enumerate(zip(tracks, segments, paths)):
        start = round(segment["sourceStart"] * SAMPLE_RATE)
        length = round(segment["end"] * SAMPLE_RATE) - round(segment["start"] * SAMPLE_RATE)
        inputs += ["-i", str(path)]
        filters.append(f"[{i}:a]aformat=sample_rates={SAMPLE_RATE}:channel_layouts=stereo,"
                       f"atrim=start_sample={start}:end_sample={start + length},asetpts=PTS-STARTPTS,"
                       f"volume={track.get('gain', 1)}[m{i}]")
    label = "m0"
    if len(segments) == 2:
        overlap = round(segments[0]["end"] * SAMPLE_RATE) - round(segments[1]["start"] * SAMPLE_RATE)
        filters.append(f"[m0][m1]acrossfade=ns={overlap}:c1=tri:c2=tri[bed]")
        label = "bed"
    run(["ffmpeg", "-v", "error", "-y", *inputs, "-filter_complex", ";".join(filters),
         "-map", f"[{label}]", "-c:a", "pcm_s16le", str(out)])
    with wave.open(str(out), "rb") as bed:
        if bed.getnframes() != round(segments[-1]["end"] * SAMPLE_RATE):
            raise CutError("music source is too short for the edit and its crossfade")
        if not any(bed.readframes(bed.getnframes())):
            raise CutError("music source renders a silent bed")


def music_record(video: Path, segments: list[dict]) -> dict:
    return {"version": 2, "sha256": hashlib.sha256(video.read_bytes()).hexdigest(), "segments": segments}


def check_music_duration(video: Path, duration: float) -> None:
    """Validate the mux covers the picture without depending on AAC packet sizes."""
    try:
        probe = subprocess.run(["ffprobe", "-v", "error", "-show_entries", "stream=codec_type,codec_name,duration",
                                "-of", "json", str(video)], capture_output=True, text=True, check=True)
        streams = json.loads(probe.stdout)["streams"]
        picture = next(stream for stream in streams if stream["codec_type"] == "video")
        sound = next(stream for stream in streams if stream["codec_type"] == "audio")
        picture_length = float(picture["duration"])
        audio_length = float(sound["duration"])
    except (OSError, subprocess.CalledProcessError, ValueError, KeyError, StopIteration) as error:
        raise CutError("cannot read the trailer's picture and music durations") from error
    if (sound["codec_name"] != "aac" or not abs(picture_length - duration) <= 0.001
            or not abs(audio_length - picture_length) <= 0.002):
        raise CutError("the trailer music must cover the full picture as AAC")


def check_music(video: Path, expected: list[dict]) -> list[str]:
    path = video.with_suffix(".music.json")
    try:
        record = json.loads(path.read_text())
        reference = music_record(video, expected)
        if not isinstance(record, dict) or record.keys() != reference.keys() or record["version"] != 2:
            raise ValueError("unknown version")
    except (OSError, ValueError):
        return [f"{path.name} is missing or unreadable; assemble the trailer again"]
    if record.get("sha256") != reference["sha256"]:
        return [f"{path.name} records a different video; assemble the trailer again"]
    if record.get("segments") != expected:
        return ["music discontinuity: soundtrack ranges do not match the continuous bed and planned crossfade"]
    try:
        check_music_duration(video, expected[-1]["end"])
    except CutError as error:
        return [str(error)]
    return []


def listen(video: Path, songs: list[Path]) -> list[str]:
    """What the finished file really plays, heard by the same check as `gm trailer --check`."""
    script = Path(__file__).resolve().with_name("listen.mjs")
    try:
        proc = subprocess.run(["node", str(script), str(video), *map(str, songs)], capture_output=True, text=True)
        if proc.returncode:
            raise CutError(f"cannot listen to the trailer: {proc.stderr[-500:].strip()}")
        return json.loads(proc.stdout)
    except (OSError, ValueError) as error:
        raise CutError(f"cannot listen to the trailer: {error}") from error


def run(cmd: list[str]) -> None:
    proc = subprocess.run(cmd, capture_output=True, text=True)
    if proc.returncode:
        raise CutError(f"{cmd[0]} failed: {proc.stderr[-1500:]}")
