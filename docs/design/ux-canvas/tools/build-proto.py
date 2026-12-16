#!/usr/bin/env python3
"""Build the canvas click-through prototype layer.

Usage: build-proto.py <project-dir> [--check]

Reads <project-dir>/prototype-links.json and tools/proto-core.js (beside this script), writes
<project-dir>/proto.js, and makes sure every board the links name loads it: one
`<script src="./proto.js"></script>` line after the support.js line and `data-proto="<Board>"` on <html>.
--check only reports what would change and exits 1 if anything is missing or a link names a missing board.
"""
import html
import json
import pathlib
import re
import sys

from canvas_registry import read_canvas, write_canvas

HERE = pathlib.Path(__file__).resolve().parent
SUPPORT = '<script src="./support.js"></script>'
TAG = '<script src="./proto.js"></script>'


def boards(links):
    names = set()
    for s in links["screens"]:
        names.add(s["board"])
        names.update((s.get("variants") or {}).values())
    for b, hs in links["links"].items():
        names.add(b)
        for h in hs:
            names.add(h["to"])
            if h.get("player"):
                names.add(h["player"])
    names.update(v for v in links["redirects"].values())
    names.discard(links.get("index"))
    return names


def esc(t):
    return html.escape(str(t), quote=True)


def screens_page(links, index):
    groups = {}
    for sc in links["screens"]:
        groups.setdefault(sc["group"], []).append(sc)
    cols = []
    for g, items in groups.items():
        rows = "".join(
            f'<a class="r" href="{esc(sc["board"])}.dc.html"><span>{esc(sc["name"])}</span>'
            f'<small>{esc(sc.get("route", ""))}</small></a>'
            for sc in items
        )
        cols.append(f'<section><h2>{esc(g)}</h2><div class="l">{rows}</div></section>')
    return f"""<!doctype html>
<html lang="en" data-proto="{index}">
<head>
<meta charset="utf-8">
<title>Screens</title>
<script src="./support.js"></script>
<script src="./proto.js"></script>
</head>
<body>
<x-dc>
<helmet>
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Nunito:wght@600;700;800&amp;display=swap">
<style>
body{{margin:0;background:#16151a}}
.w{{box-sizing:border-box;min-height:100vh;padding:48px max(5vw,16px);font-family:Nunito,system-ui,sans-serif;color:#f4f2fa;background:#16151a}}
h1{{margin:0 0 32px;font-size:44px;line-height:1.05;font-weight:800}}
.g{{display:grid;grid-template-columns:repeat(auto-fill,minmax(min(100%,300px),1fr));gap:32px 24px;align-items:start}}
h2{{margin:0 0 10px;font-size:20px;font-weight:800}}
.l{{display:flex;flex-direction:column;border-radius:16px;overflow:hidden;background:rgba(14,13,20,.58);box-shadow:inset 0 0 0 1px rgba(255,255,255,.1)}}
.r{{display:flex;flex-direction:column;gap:2px;padding:12px 16px;min-height:44px;box-sizing:border-box;color:#f4f2fa;text-decoration:none;border-top:1px solid rgba(255,255,255,.07)}}
.r:first-child{{border-top:0}}
.r:hover,.r:focus-visible{{background:rgba(255,255,255,.08);outline:none}}
.r span{{font-size:16px;font-weight:700}}
.r small{{font-size:13px;color:#b9b4c8}}
</style>
</helmet>
<main class="w">
<h1>Screens</h1>
<div class="g">{''.join(cols)}</div>
</main>
</x-dc>
<script type="text/x-dc" data-dc-script data-props='{{"$preview":{{"width":1280,"height":1600}}}}'>
class Component extends DCLogic {{
  renderVals() {{
    return {{}};
  }}
}}
</script>
</body>
</html>
"""


def main():
    proj = pathlib.Path(sys.argv[1])
    check = "--check" in sys.argv
    links = json.loads((proj / "prototype-links.json").read_text())
    problems, changed = [], []
    for name in sorted(boards(links)):
        f = proj / f"{name}.dc.html"
        if not f.exists():
            problems.append(f"missing board: {name}")
            continue
        src = f.read_text()
        new = src
        if TAG not in new:
            if SUPPORT not in new:
                problems.append(f"no support.js line: {name}")
                continue
            new = new.replace(SUPPORT, SUPPORT + "\n" + TAG, 1)
        if f'data-proto="{name}"' not in new:
            new = re.sub(r"<html\b", f'<html data-proto="{name}"', new, count=1)
        if new != src:
            changed.append(name)
            if not check:
                f.write_text(new)
    index = links.get("index")
    if index:
        page = screens_page(links, index)
        f = proj / f"{index}.dc.html"
        if not f.exists() or f.read_text() != page:
            changed.append(f.name)
            if not check:
                f.write_text(page)
        canvas = read_canvas(proj / "canvas.json")
        key = f"{index}.dc.html"
        if key not in canvas["boards"]:
            cov = canvas["boards"].get("Coverage.dc.html", {"x": 0, "y": 0, "w": 0, "page": None})
            canvas["boards"][key] = {"x": cov["x"] + cov["w"] + 120, "y": cov["y"], "w": 1280, "h": 1600,
                                     "title": "Prototype: every screen", "page": cov.get("page"),
                                     "expand": "fill", "is_interactive": True}
            if "Coverage.dc.html" in canvas["order"]:
                canvas["order"].insert(canvas["order"].index("Coverage.dc.html") + 1, key)
            else:
                canvas["order"].append(key)
            changed.append("canvas.json")
            if not check:
                write_canvas(proj / "canvas.json", canvas)
    core = (HERE / "proto-core.js").read_text()
    js = core.replace("__LINKS__", json.dumps({k: links[k] for k in ("screens", "redirects", "links", "index") if k in links}, separators=(",", ":")))
    out = proj / "proto.js"
    if not out.exists() or out.read_text() != js:
        changed.append("proto.js")
        if not check:
            out.write_text(js)
    for p in problems:
        print(p)
    print(f"{'would change' if check else 'changed'}: {len(changed)} files")
    for c in changed:
        print(" ", c)
    sys.exit(1 if problems or (check and changed) else 0)


main()
