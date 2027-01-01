"""Draw the catalogue preview of every asset that has none, at intake or for the whole library (#3455).

usage: node services/api/dist/catalog/preview-coverage-report.js <assets-root> --missing [--pack ID] > missing.jsonl
       gm py -- -I scripts/assets/catalogue_previews.py missing.jsonl [--root DIR] [--workers N] [--no-cards] [--guard CMD]
writes packs/<id>/thumbnails/*.png and, unless --no-cards, previews.thumb (previews.specimen for a font) in each card.

The list is the coverage report's own, so what counts as missing here is what counts as missing there. Models are drawn
by apps/web/tools/render-gltf.mjs, everything else by catalogue_stills.py. The formats of one model (glb, FBX, OBJ)
share a drawing; when the first format cannot be drawn the next one is tried. An asset without a card keeps none: a
single card would claim its vendor folder. The catalogue finds its picture by name, thumbnails/file-<hash>.png.
A finished drawing is kept, so an interrupted run goes on where it stopped. Run it through the heavy slice.
"""
import argparse
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import time
from collections import defaultdict
from concurrent.futures import ProcessPoolExecutor, ThreadPoolExecutor, as_completed
from dataclasses import dataclass
from datetime import datetime
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
from three_d import UNITY_GLB_DIR, model_key  # noqa: E402

REPO = HERE.parents[1]
ROOT = Path(os.environ.get("OGM_ASSETS_ROOT", REPO / "assets-local"))
RENDERER = REPO / "apps/web/tools/render-gltf.mjs"
VALIDATOR = REPO / "packages/contracts/bin/validate-cards.mjs"
TOOL = "catalogue-previews@0.1"
MODELS = (".glb", ".gltf", ".fbx", ".obj")  # best first: a glb carries its own pictures
BATCH = 60
TIMEOUT_MS = 600_000  # a 285 MB scan takes minutes


@dataclass(frozen=True)
class Asset:
    id: str
    kind: str
    pack: str
    source: str | None  # packs/<pack>/<version>/extracted/<file>

    @property
    def key(self) -> str:
        return self.id.split("/", 1)[1].rsplit("@", 1)[0]

    @property
    def suffix(self) -> str:
        return Path(self.source or "").suffix.lower()

    def card(self, root: Path) -> Path:
        return root / "packs" / self.pack / "cards" / f"{self.key}.card.json"

    def thumbnail(self, key: str | None = None) -> str:
        return f"packs/{self.pack}/thumbnails/{key or self.key}.png"


@dataclass
class Drawing:
    output: str
    assets: list[Asset]

    @property
    def models(self) -> list[Asset]:
        return sorted((a for a in self.assets if a.suffix in MODELS), key=lambda a: (MODELS.index(a.suffix), a.source))


def plan(assets: list[Asset]) -> list[Drawing]:
    """One drawing per model, whatever its formats, and one per other asset."""
    drawings: dict[str, Drawing] = {}
    for asset in assets:
        output = asset.thumbnail()
        if asset.suffix in MODELS:
            local = Path(*Path(asset.source).parts[4:])
            if local.parts[0] == UNITY_GLB_DIR.name:
                local = Path(*local.parts[1:])
            output = asset.thumbnail(model_key(local, asset.pack))
        drawing = drawings.setdefault(output, Drawing(output, []))
        if drawing.assets and (asset.suffix in MODELS) != (drawing.assets[0].suffix in MODELS):
            raise ValueError(f"{asset.id} and {drawing.assets[0].id} would share {output}")
        drawing.assets.append(asset)
    return list(drawings.values())


def pack_order(root: Path, packs: set[str]) -> list[str]:
    """Packs that our games already use first, then those a maker may put in a game, then the rest."""
    try:
        games = json.loads((root / "index/used-in.json").read_text(encoding="utf-8"))["games"].values()
    except FileNotFoundError:
        games = []
    used = {asset.split(":", 1)[1].split("/", 1)[0] for game in games for asset in game["assets"]}

    def allowed(pack: str) -> bool:
        for name in ("collection.card.json", "pack.json"):
            path = root / "packs" / pack / name
            if not path.is_file():
                continue
            data = json.loads(path.read_text(encoding="utf-8"))
            rights = [data.get("rights"), *(v.get("usage_rights") for v in (data.get("versions") or {}).values())]
            uses = [r["uses"] for r in rights if r and "uses" in r]
            if uses:
                return any("in-game" in use for use in uses)
        return False

    return sorted(packs, key=lambda pack: (pack not in used, not allowed(pack), pack))


def render(root: Path, batch: list[tuple[Drawing, Asset]], finish: str | None = None) -> dict[str, str]:
    with tempfile.NamedTemporaryFile("w", suffix=".json") as jobs:
        json.dump([{"path": a.source, "output": d.output, "timeoutMs": TIMEOUT_MS, "finish": finish} for d, a in batch], jobs)
        jobs.flush()
        run = subprocess.run(["node", str(RENDERER), "--root", str(root), "--jobs", jobs.name], capture_output=True, text=True)
    results = [json.loads(line) for line in run.stdout.splitlines()]
    if len(results) == len(batch):
        return {d.output: r["error"].splitlines()[0][:300] for (d, _), r in zip(batch, results) if not r["ok"]}
    # the renderer died: what it finished is on disk
    reason = (run.stderr.strip() or f"renderer exited {run.returncode}")[-300:]
    return {d.output: reason for d, _ in batch if not (root / d.output).is_file()}


def render_batch(root: Path, batch: list[tuple[Drawing, Asset]]) -> dict[str, str]:
    """Draw one pack's models in one browser, very dark ones again in more light, then in clay. Returns the error of each that failed."""
    from catalogue_stills import is_blank, is_dark

    errors = render(root, batch)
    for drawing, _ in batch:
        if drawing.output not in errors and is_blank(root / drawing.output):
            (root / drawing.output).unlink()
            errors[drawing.output] = "the render is empty"
    dark = [(d, a) for d, a in batch if d.output not in errors]
    for finish, limit in (("bright", 35), ("clay", 60)):  # in more light, dark has to be clearly lighter
        dark = [(d, a) for d, a in dark if is_dark(root / d.output, limit)]
        if dark:
            render(root, dark, finish)  # one that fails keeps the picture it has
    return errors


class Stopped(Exception):
    """The guard said stop. What is drawn is kept, and the same command goes on from there."""


def draw_models(root: Path, drawings: list[Drawing], workers: int, guard: str | None = None) -> dict[str, str]:
    failed: dict[str, str] = {}
    order = pack_order(root, {d.assets[0].pack for d in drawings})

    def draw(batch):
        if guard and subprocess.run(guard, shell=True).returncode:
            raise Stopped
        return render_batch(root, batch)

    pending = [d for d in drawings if not (root / d.output).is_file()]
    for attempt in range(max((len(d.models) for d in pending), default=0)):
        packs = defaultdict(list)
        for drawing in pending:
            if attempt < len(drawing.models):
                packs[drawing.assets[0].pack].append((drawing, drawing.models[attempt]))
        batches = [jobs[at:at + BATCH] for jobs in (packs[pack] for pack in order if pack in packs) for at in range(0, len(jobs), BATCH)]
        with ThreadPoolExecutor(workers) as pool:
            started = time.monotonic()
            running = {pool.submit(draw, batch): batch for batch in batches}
            for done, future in enumerate(as_completed(running), 1):
                errors = future.result()
                failed.update(errors)
                for drawing, _ in running[future]:
                    if drawing.output not in errors:
                        failed.pop(drawing.output, None)
                print(f"models: batch {done}/{len(batches)} {running[future][0][1].pack}, {len(errors)} failed, "
                      f"{time.monotonic() - started:.0f} s", file=sys.stderr, flush=True)
        pending = [d for d in pending if d.output in failed]
    return failed


def draw_still(root: Path, drawing: Drawing) -> str | None:
    from catalogue_stills import STILLS, draw_still as draw

    asset = drawing.assets[0]
    if asset.suffix not in STILLS:
        return f"nothing draws {asset.suffix or 'an asset without a source file'}"
    try:
        draw(root / asset.source, root / drawing.output)
    except Exception as error:  # one broken vendor file must not stop the library
        return f"{type(error).__name__}: {error}"[:300]


def draw_stills(root: Path, drawings: list[Drawing], workers: int) -> dict[str, str]:
    pending = [d for d in drawings if not (root / d.output).is_file()]
    with ProcessPoolExecutor(workers) as pool:
        errors = pool.map(draw_still, [root] * len(pending), pending, chunksize=4)
        return {d.output: error for d, error in zip(pending, errors) if error}


def card_edit(root: Path, asset: Asset, output: str, now: str) -> tuple[Path, str, str] | None:
    """(path, old text, new text) of a card that takes the preview, or None for one a person has settled."""
    path = asset.card(root)
    text = path.read_text(encoding="utf-8")
    card = json.loads(text)
    role = "specimen" if asset.kind == "font" else "thumb"
    provenance = card.setdefault("provenance", {})
    locked = any((provenance.get(field) or {}).get("locked") for field in ("*", "previews", f"previews.{role}"))
    if card["id"] != asset.id or card.get("status") == "reviewed" or locked or (card.get("previews") or {}).get(role):
        return None
    card.setdefault("previews", {})[role] = output
    provenance[f"previews.{role}"] = {"by": "code", "tool": TOOL, "at": now, "input": asset.source[-200:]}  # a card takes no more
    return path, text, json.dumps(card, indent=2) + "\n"


def write_cards(edits: list[tuple[Path, str, str]]) -> int:
    """Check every new card against the contract, then write those nobody changed meanwhile."""
    parts = [path.with_name(path.name + ".part") for path, _, _ in edits]
    try:
        for part, (_, _, new) in zip(parts, edits):
            part.write_text(new, encoding="utf-8")
        run = subprocess.run(["node", str(VALIDATOR), "--paths-stdin"], input=json.dumps([str(p) for p in parts]),
                             capture_output=True, text=True)
        if run.returncode:
            raise SystemExit(f"no card was written: {(run.stdout + run.stderr)[-3000:]}")
        fresh = [(part, path) for part, (path, old, _) in zip(parts, edits) if path.read_text(encoding="utf-8") == old]
        for part, path in fresh:
            part.replace(path)
        return len(fresh)
    finally:
        for part in parts:
            part.unlink(missing_ok=True)


def main(argv=None) -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("missing", type=Path, help="the coverage report's --missing list")
    parser.add_argument("--root", type=Path, default=ROOT)
    parser.add_argument("--workers", type=int, default=2)
    parser.add_argument("--no-cards", action="store_true", help="draw only: a card edit makes the published index stale")
    parser.add_argument("--guard", help="a command asked before every batch; when it fails the run stops, to go on later")
    args = parser.parse_args(argv)
    root = args.root.resolve(strict=True)
    assets = [Asset(**json.loads(line)) for line in args.missing.read_text(encoding="utf-8").splitlines()]
    drawings = plan(assets)
    models = [d for d in drawings if d.models]
    failed = draw_stills(root, [d for d in drawings if not d.models], args.workers)
    try:
        failed |= draw_models(root, models, args.workers, args.guard)
    except Stopped:
        print("stopped by the guard; run the same command to go on", file=sys.stderr)
        return 75
    edits, settled = [], 0
    now = datetime.now().astimezone().isoformat(timespec="seconds")
    for drawing in (d for d in drawings if d.output not in failed):
        for asset in drawing.assets:
            if asset.card(root).is_file():
                edit = card_edit(root, asset, drawing.output, now)
                settled += edit is None
                edits += [edit] if edit else []
            elif asset.thumbnail() != drawing.output:
                shutil.copyfile(root / drawing.output, root / asset.thumbnail())
    written = 0 if args.no_cards or not edits else write_cards(edits)
    for drawing in drawings:
        if drawing.output in failed:
            print(json.dumps({"failed": [a.id for a in drawing.assets], "source": drawing.assets[0].source, "error": failed[drawing.output]}))
    print(json.dumps({"assets": len(assets), "drawings": len(drawings), "failed": len(failed), "cards_written": written,
                      "cards_left": settled + (len(edits) - written)}))
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
