"""Turn a flat pixel scene into a Wet Pixels stage with an open river (references/living-water.md).

    living_water.py plan   scene.json OUT        cards, water maps and OUT/stage.json for `wet_pixels stage`
    living_water.py maps   OUT DRY WET PROJECT   ripple and land-wetness maps for the compiled Godot project

scene.json (pictures beside it, hard alpha, sizes in art pixels):
    {"size": [W, H], "ground": "ground.png", "water": "water.png", "light": {...} (optional Wet Pixels light),
     "things": [{"image": "tree.png", "at": [left, top]}, ...] back to front,
     "actors": [... ready Wet Pixels actors, such as the hero ...]}
water.png is white where the open river shows, black elsewhere.
"""
import argparse
import json
import shutil
from pathlib import Path

import numpy as np
from PIL import Image

MOST_CARDS = 30  # the shader holds 32 faces; the wall and the floor take two
PHASES = 12
WET_STEPS = 9


def hard_sprite(image):
    """Hard alpha, without the soft dark pixels of a painted shadow: the stage casts its own."""
    px = np.asarray(image.convert('RGBA')).copy()
    alpha, light = px[..., 3], px[..., :3].max(-1)
    px[..., 3] = np.where((alpha >= 240) | ((alpha > 127) & (light > 40)), 255, 0)
    return px


def load_things(folder, things, height):
    out = []
    for thing in things:
        px = hard_sprite(Image.open(folder / thing['image']))
        rows = np.where(px[..., 3].any(1))[0]
        if not len(rows):
            continue
        x, y = thing['at']
        foot = y + int(rows[-1]) + 1
        if not 1 < foot <= height:
            raise SystemExit(f"{thing['image']}: its foot line {foot} is outside the scene (2 to {height})")
        out.append({'px': px, 'x': x, 'y': y, 'foot': foot})
    return out


def overlap(a, b):
    left, top = max(a['x'], b['x']), max(a['y'], b['y'])
    right = min(a['x'] + a['px'].shape[1], b['x'] + b['px'].shape[1])
    bottom = min(a['y'] + a['px'].shape[0], b['y'] + b['px'].shape[0])
    if left >= right or top >= bottom:
        return False
    cut = [t['px'][top - t['y'] : bottom - t['y'], left - t['x'] : right - t['x'], 3] for t in (a, b)]
    return bool((cut[0] & cut[1]).any())


def reflected(thing, water):
    """How many of its mirrored pixels land on water: those show a wrong foot line."""
    ys, xs = np.where(thing['px'][..., 3] > 0)
    rows, cols = 2 * thing['foot'] - (thing['y'] + ys) - 1, thing['x'] + xs
    inside = (rows >= 0) & (rows < water.shape[0]) & (cols >= 0) & (cols < water.shape[1])
    return int(water[rows[inside], cols[inside]].sum())


def group(things, water, most):
    """Share cards so that what reflects stays nearest its own foot line; the draw order never changes."""
    for i, thing in enumerate(things):
        thing['line'] = max([thing['foot'], *(t['line'] for t in things[:i] if overlap(t, thing))])
        thing['weight'] = 0.002 + reflected(thing, water) / 2000
    things = sorted(things, key=lambda t: t['line'])  # stable: keeps back to front within one line
    line = np.array([t['line'] for t in things], float)
    foot = np.array([t['foot'] for t in things], float)
    weight = np.array([t['weight'] for t in things])
    n = len(things)
    best, cut = np.full((most + 1, n + 1), np.inf), {}
    best[0, 0] = 0
    for k in range(1, most + 1):
        for end in range(1, n + 1):
            if end < n and line[end] == line[end - 1]:
                continue
            for start in range(end):
                if best[k - 1, start] == np.inf:
                    continue
                off = (weight[start:end] * (line[end - 1] - foot[start:end]) ** 2).sum()
                if best[k - 1, start] + off < best[k, end]:
                    best[k, end], cut[k, end] = best[k - 1, start] + off, start
    k, end, cards = int(np.argmin(best[:, n])), n, []
    while end:
        start = cut[k, end]
        cards.append(things[start:end])
        k, end = k - 1, start
    return cards[::-1]


def ripple(water, phase, strength):
    """One of 12 looping ripple normals, in hard steps; the tool itself has no open-water waves."""
    y, x = np.mgrid[0 : water.shape[0], 0 : water.shape[1]].astype(float)
    turn = 2 * np.pi * phase / PHASES
    wave = np.sin(2 * np.pi * (y / 9 + 0.9 * np.sin(x / 37 + y / 61) + 0.35 * np.sin(x / 11 - y / 23)) - turn)
    wave += 0.6 * np.sin(2 * np.pi * (y / 5.2 + 0.7 * np.sin(x / 23 - y / 47)) + 2 * turn)
    out = np.full((*water.shape, 4), (128, 128, 255, 0), 'u1')
    out[..., 0] = 128 + 127 * np.round(np.clip(wave / 1.6, -1, 1) * 2) / 2 * strength
    out[..., 3] = np.where(water, 255, 0)
    return Image.fromarray(out)


def response(water, land):
    """Red: how matte. Blue: how much water film. The river is always wet; the land takes `land`."""
    out = np.zeros((*water.shape, 3))
    out[..., 0], out[..., 2] = np.where(water, 0.5, 0.12), np.where(water, 1.0, land)
    return Image.fromarray((out * 255).round().astype('u1'))


def plan(scene_path, out, cards, strength):
    scene, folder = json.loads(scene_path.read_text()), scene_path.parent
    width, height = scene['size']
    actors = scene.get('actors', [])
    most = min(cards, MOST_CARDS - len(actors))
    ground = Image.open(folder / scene['ground']).convert('RGB')
    water = np.asarray(Image.open(folder / scene['water']).convert('L')) > 127
    if ground.size != (width, height) or water.shape != (height, width):
        raise SystemExit('ground and water must have the size of the scene')
    things = load_things(folder, scene['things'], height)
    out.mkdir(parents=True)
    floor = (0, 1, width, height)  # row 0 is the wall: the stage needs a horizon of at least 1
    ground.crop(floor).save(out / 'ground.png')
    for name, land in (('dry', 0), ('wet', 0.5)):
        response(water, land).crop(floor).save(out / f'response-{name}.png')
    for phase in range(PHASES):
        ripple(water, phase, strength).crop(floor).save(out / f'ripple{phase:02d}.png')
    made, worst = [], 0
    for i, members in enumerate(group(things, water, most)):
        foot = int(max(t['line'] for t in members))
        card = Image.new('RGBA', (width, height))
        for t in members:
            image = Image.fromarray(t['px'])
            card.paste(image, (t['x'], t['y']), image)
            if reflected(t, water):
                worst = max(worst, foot - t['foot'])
        left, top, right, _ = card.getbbox()
        card = card.crop((left, top, right, foot))
        card.save(out / f'card{i:02d}.png')
        middle = card.width // 2
        made.append({'name': f'card-{i:02d}', 'source': f'card{i:02d}.png', 'cell': list(card.size), 'ms': 1000,
                     'pivot': [middle, card.height], 'at': [left + middle, foot], 'material': 'matte', 'relief': 0.5})
    for actor in actors:
        sources = [clip['source'] for clip in actor.get('clips', {}).values()] or [actor['source']]
        for source in sources:
            shutil.copyfile(folder / source, out / source)
    stage = {
        'size': [width, height], 'horizon': 1, 'backdrop': {'color': '#9fc4d8', 'material': 'matte', 'distant': True},
        'ground': {'source': 'ground.png', 'cell': [width, height - 1], 'count': 1, 'ms': 1000, 'relief': 0.35,
                   'response': 'response-dry.png', 'normal': 'ripple00.png'},
        'actors': made + actors, 'hour': 9.5, 'wet': 1, 'rain': 0, 'wind': 0.1, 'mist': 0, 'bounce': 0.5,
        'interactive': False, 'lights': [scene['light']] if 'light' in scene else [],
    }
    for name in ('dry', 'wet'):
        stage['ground']['response'] = f'response-{name}.png'
        (out / ('stage.json' if name == 'dry' else 'stage-wet.json')).write_text(json.dumps(stage, indent=1))
    print(f'{len(things)} things on {len(made)} cards; a reflection is at most {worst} px off its foot line')


def maps(out, dry, wet, project):
    """Write project/ripple00-11.png (slope_map) and project/land0-8.png (surface_map)."""
    a, b = (json.loads((folder / 'stage.json').read_text()) for folder in (dry, wet))
    if a['surfaces'] != b['surfaces']:
        raise SystemExit('the dry and wet stages were packed differently; compile both from one plan')
    x, y = a['surfaces'][1]['frames'][0]['uv']  # surface 0 is the wall, 1 the floor
    slope = np.asarray(Image.open(dry / 'slope.png')).copy()
    for phase in range(PHASES):
        wave = np.asarray(Image.open(out / f'ripple{phase:02d}.png'))
        part, mask = slope[y : y + wave.shape[0], x : x + wave.shape[1]], wave[..., 3] > 0
        if phase == 0 and np.abs(part[mask][:, :2].astype(int) - wave[mask][:, :2]).max(initial=0) > 2:
            raise SystemExit('the floor is not where stage.json says; this is another Wet Pixels version')
        part[mask, :2] = wave[mask, :2]
        Image.fromarray(slope).save(project / f'ripple{phase:02d}.png')
    low, high = (np.asarray(Image.open(folder / 'response.png')).astype(float) for folder in (dry, wet))
    for step in range(WET_STEPS):
        mix = low + (high - low) * step / (WET_STEPS - 1)
        Image.fromarray(mix.round().astype('u1')).save(project / f'land{step}.png')


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    commands = parser.add_subparsers(dest='command', required=True)
    first = commands.add_parser('plan')
    first.add_argument('scene', type=Path)
    first.add_argument('out', type=Path, help='a new folder')
    first.add_argument('--cards', type=int, default=28)
    first.add_argument('--ripple', type=float, default=0.15, help='0.11 is calm, 0.2 is busy')
    second = commands.add_parser('maps')
    for name in ('out', 'dry', 'wet', 'project'):
        second.add_argument(name, type=Path)
    args = parser.parse_args()
    if args.command == 'plan':
        plan(args.scene, args.out, args.cards, args.ripple)
    else:
        maps(args.out, args.dry, args.wet, args.project)


if __name__ == '__main__':
    main()
