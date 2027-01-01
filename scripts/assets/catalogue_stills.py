"""Catalogue previews of assets that are not models: fonts, TGA/BMP/PSD/EXR/HDR pictures and Unity .anim clips (#3455)."""
import json
import re
import subprocess
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw, ImageFont

SIZE = 512
# The model renderer's page (apps/web/tools/render-gltf-page.html) uses the same paper.
PAPER, INK = (233, 225, 204), (41, 37, 31)
AXES = ((178, 58, 46), (74, 124, 58), (49, 92, 160))  # x, y, z
ROWS = ("ABCDEFGHIJKLM", "NOPQRSTUVWXYZ", "abcdefghijklm", "nopqrstuvwxyz", "0123456789")
# Normal, roughness, mask and height maps hold numbers, not light: show them as stored.
DATA_MAP = re.compile(r"_(?:n|nrm|normal|r|m|ao|orm\w?|h|height|mask\w*|opacity)(?:_\w)?$", re.I)
# Decoded textures can be 16K; PIL's decompression guard is for untrusted uploads, these are installed packs.
Image.MAX_IMAGE_PIXELS = None


def specimen(source: Path) -> Image.Image:
    """A large Aa over the alphabet and digits, each fitted by its ink because display faces overshoot their metrics."""
    probe = ImageFont.truetype(str(source), 100)
    missing = bytes(probe.getmask("\uffff"))
    drawable = lambda text: "".join(c for c in text if probe.getbbox(c)[2] > probe.getbbox(c)[0] and bytes(probe.getmask(c)) != missing)
    rows = [row for row in map(drawable, ROWS) if row]
    if not rows:
        raise ValueError("font draws no Latin letter or digit")
    canvas = Image.new("RGB", (SIZE, SIZE), PAPER)
    draw = ImageDraw.Draw(canvas)

    def fit(text, width, height):
        left, top, right, bottom = probe.getbbox(text)
        return 100 * min(width / (right - left), height / (bottom - top))

    def place(text, size, middle):
        face = ImageFont.truetype(str(source), max(1, int(size)))
        left, top, right, bottom = face.getbbox(text)
        draw.text(((SIZE - left - right) / 2, middle - (top + bottom) / 2), text, font=face, fill=INK)

    head = drawable("Aa") or rows[0][:2]
    place(head, fit(head, 420, 190), 132)
    size = min(fit(row, 448, 38) for row in rows)
    for index, row in enumerate(rows):
        place(row, size, 278 + index * 49)
    return canvas


def srgb(linear: np.ndarray) -> np.ndarray:
    return np.where(linear <= 0.0031308, linear * 12.92, 1.055 * np.power(np.maximum(linear, 1e-9), 1 / 2.4) - 0.055)


def tone_map(pixels: np.ndarray, data_map: bool) -> np.ndarray:
    """Linear float pixels to 0..1 for the screen. A sky brighter than white is exposed for its bright parts."""
    pixels = np.nan_to_num(pixels, nan=0.0, posinf=65504.0, neginf=0.0).clip(0)
    if data_map:
        return pixels.clip(0, 1)
    if pixels.max() > 1.01:
        exposed = pixels / max(float(np.percentile(pixels.mean(axis=2), 90)), 1e-6) * 1.5
        pixels = exposed / (1 + exposed)
    return srgb(pixels).clip(0, 1)


def float_picture(source: Path) -> Image.Image:
    probe = json.loads(subprocess.run(
        ["ffprobe", "-v", "error", "-select_streams", "v:0", "-show_entries", "stream=width,height", "-of", "json", str(source)],
        check=True, capture_output=True, text=True).stdout)["streams"][0]
    scale = min(1, SIZE / max(probe["width"], probe["height"]))
    width, height = max(1, round(probe["width"] * scale)), max(1, round(probe["height"] * scale))
    raw = subprocess.run(
        ["ffmpeg", "-nostdin", "-v", "error", "-i", str(source), "-frames:v", "1", "-vf", f"scale={width}:{height}:flags=area",
         "-f", "rawvideo", "-pix_fmt", "gbrpf32le", "-"], check=True, capture_output=True).stdout
    green, blue, red = np.frombuffer(raw, "<f4").reshape(3, height, width)
    shown = tone_map(np.dstack([red, green, blue]), bool(DATA_MAP.search(source.stem)))
    return Image.fromarray((shown * 255 + 0.5).astype("uint8"))


def picture(source: Path) -> Image.Image:
    if source.suffix.lower() in (".exr", ".hdr"):
        return float_picture(source)
    with Image.open(source) as image:
        image.thumbnail((SIZE, SIZE))
        # Alpha is usually gloss or a mask, so the colours are the picture; a flat colour leaves only the alpha to see.
        flat = all(low == high for low, high in image.convert("RGB").getextrema())
        return image.getchannel("A").convert("RGB") if flat and "A" in image.getbands() else image.convert("RGB")


def curves(source: Path) -> Image.Image:
    """The clip's keyframes over time, one line per axis. The axes of one curve share a scale, so a big move looks big."""
    text = source.read_text(encoding="utf-8", errors="replace").split("m_SampleRate:")[0]
    text = re.sub(r"\s+", " ", text)  # Unity folds long lines
    lines = []
    for block in re.findall(r"\bm_Curve: (.*?) m_PreInfinity:", text):
        times = [float(time) for time in re.findall(r"\btime: (\S+)", block)]
        values = re.findall(r"\bvalue: (?:\{x: ([^,]+), y: ([^,}]+)(?:, z: ([^,}]+))?[^}]*\}|(\S+))", block)
        if len(times) != len(values):
            raise ValueError("keyframe times and values differ in number")
        axes = [(colour, [float(value[index]) for value in values]) for index, colour in enumerate((*AXES, INK)) if values and values[0][index]]
        span = max((max(axis) - min(axis) for _, axis in axes), default=0) or 1
        lines += [(colour, times, [(value - (max(axis) + min(axis)) / 2) / span for value in axis]) for colour, axis in axes]
    if not lines:
        raise ValueError("clip has no curves")
    canvas = Image.new("RGB", (SIZE * 2, SIZE * 2), PAPER)
    draw = ImageDraw.Draw(canvas)
    start = min(min(times) for _, times, _ in lines)
    length = max(max(times) for _, times, _ in lines) - start or 1
    for colour, times, heights in lines:
        points = [(96 + 832 * (time - start) / length, 512 - 768 * height) for time, height in zip(times, heights)]
        draw.line(points, fill=colour, width=8, joint="curve")
        for x, y in points if len(points) <= 24 else ():
            draw.ellipse((x - 13, y - 13, x + 13, y + 13), fill=colour)
    return canvas.resize((SIZE, SIZE), Image.LANCZOS)


STILLS = {
    **dict.fromkeys((".ttf", ".otf", ".woff", ".woff2"), specimen),
    **dict.fromkeys((".tga", ".bmp", ".psd", ".exr", ".hdr"), picture),
    ".anim": curves,
}


def draw_still(source: Path, output: Path) -> None:
    image = STILLS[source.suffix.lower()](source)
    output.parent.mkdir(parents=True, exist_ok=True)
    part = output.with_name(output.name + ".part")
    image.save(part, format="PNG", optimize=True)
    part.replace(output)


def is_blank(path: Path) -> bool:
    """Whether a model's render shows only the page behind it."""
    with Image.open(path) as image:
        pixels = np.asarray(image.convert("RGB")).astype(int)
    return int((np.abs(pixels - pixels[0, 0]).max(axis=2) > 12).sum()) < 60


def is_dark(path: Path, limit: float = 35) -> bool:
    """Whether a model came out so dark that its shape is lost."""
    with Image.open(path) as image:
        pixels = np.asarray(image.convert("RGB")).astype(int)
    drawn = pixels[np.abs(pixels - pixels[0, 0]).max(axis=2) > 12]
    return len(drawn) > 0 and float((drawn @ [0.2126, 0.7152, 0.0722]).mean()) < limit
