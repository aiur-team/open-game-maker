"""Measure loose 2D pixel packs into item cards: one card per sprite, animation, tile sheet or icon (core #1503).

Vendor layouts differ, so items are found by rules, not per-vendor code:
- the frames of one animation are one item: files named `<name>_<n>`, `<name>_f<n>` or a folder of bare numbers
  (`frame0013.png`, `826.png`) that share one size;
- the same item exported several ways is one item with the other files as companions: size folders (`32x32`) and
  layout folders (`PNG`, `spritesheet`, `grid`, `packed`, `lit`, `strict`, `individual sprites`) are not part of its name;
- a PVFX `manifest.json` beside a sheet supplies the frame size, count and timing;
- a single strip named like an animation (`Attack.png`, `run`, `idle`) whose width is a whole number of square frames
  is measured as one.
Facts come from PNG headers and file names only; the pack is never changed.

Kenney 2D packs (core #2391) take their camera and default subkind from data/kenney_2d.json and add three rules:
scale folders (`Default`, `Double`, `Retina`, `2x`, `Glow (2×)`) are exports of the same item; vector, atlas, tilesheet
and engine-project folders are skipped while other PNGs remain; numbered tiles (`tile_0042`) are one tile set, not
the frames of an animation.
"""
import argparse
from collections import defaultdict
import json
from pathlib import Path
import re
import sys

sys.path.insert(0, str(Path(__file__).resolve().parent))
import smallscaleint  # noqa: E402
from smallscaleint import NOW, png_info, source  # noqa: E402

REPO = Path(__file__).resolve().parents[2]

TOOL = 'pixel-drops@0.1'
NB3 = 'nb3-pixel-character-craft'
SKIP_DIRS = {'legacy', '__macosx'}
LAYOUT_DIRS = {'png', 'pngs', 'spritesheet', 'spritesheets', 'sprite sheets', 'grid', 'packed', 'lit', 'strict',
               'individual sprites', 'separated files', 'frames', 'separateanim', 'separate anim'}
SIZE_DIR = re.compile(r'^\d+x\d+$')
GENERIC_STEM = re.compile(r'^(?:frame|sprite|sprite-sheet|spritesheet|sheet|tile)?[_\- ]?\d*$', re.IGNORECASE)
NUMBERED = re.compile(r'^(.*?[A-Za-z].*?)(?:[_\- ]f?|_frame)(\d+)$', re.IGNORECASE)
ANIM_WORDS = re.compile(r'\b(?:anim|animation|attack\d*|atk|walk|run|idle|death|die|dead|hurt|hit|jump|cast|cleave|'
                        r'special|smear|slash)\b')
# Checked by subkind order: the first rule whose words appear in the item's path wins; the pack default is the fallback.
SUBKIND_WORDS = (
    ('button', r'\b(?:button|buttons|input)\b'),
    ('panel', r'\b(?:dialog|panel|banner|ribbon|theme)\b'),
    ('hud', r'\b(?:ui|hud|healthbar|health|emote|bar|faceset)\b'),
    ('icon', r'\b(?:icons?|iconset)\b'),
    ('tile', r'\b(?:tiles?|tileset|tilemap|terrain|atlas|floor|walls?|ground|water|bridge|cliff)\b'),
    ('fx', r'\b(?:fx|vfx|effects?|explosions?|smoke|spark|slash|magic|spell|fire|lightning|impact|particle)\b'),
    ('character', r'\b(?:actor|character|characters|units?|troops?|boss|monster|enemy|hero|npc|animal|demon|'
                  r'minotaur|mino|slime|pawn|warrior|archer|lancer|monk|knight|goblin|ogre|orc|elf|wizard|dwarf|'
                  r'skeleton|zombie|imp|lizard|chort|necromancer)\b'),
    ('item', r'\b(?:items?|weapons?|potion|flask|coin|chest|food|sword|bow|shield|loot|resources?)\b'),
)
UI_SUBKINDS = {'button', 'panel', 'hud', 'icon'}
# Judgment per pack (looked at each pack's store shots and contact sheet, 2026-12-09): camera and default subkind.
PACKS = {
    'nerijs-pvfx-foundry': ('none', 'fx'),
    'untiedgames-super-pixel-effects-gigapack-free': ('none', 'fx'),
    'bdragon1727-1050-rpg-effects-free': ('none', 'fx'),
    'pixelboy-ninja-adventure': ('topdown', 'prop'),
    'ansimuz-gothicvania-legacy': ('side', 'prop'),
    'hattap-ufo-asset-pack': ('side', 'character'),
    'pixelfrog-tiny-swords-enemy': ('topdown', 'character'),
    'pixelfrog-tiny-swords': ('three-quarter', 'prop'),
    '0x72-dungeontileset-ii': ('three-quarter', 'prop'),
    'clockworkraven-raven-fantasy-icons-free': ('none', 'icon'),
    'chierit-boss-minotaur-free': ('side', 'character'),
    'chierit-boss-demon-slime-free': ('side', 'character'),
    'maxparata-monogon-isometric-dungeon-sample': ('iso', 'prop'),
    NB3: ('none', 'character'),
}

# Kenney 2D: judgment per pack (pack name and folders, store previews where the name was unclear, 2026-12-11).
KENNEY = json.loads((Path(__file__).resolve().parent / 'data' / 'kenney_2d.json').read_text())
KENNEY_SCALE_DIR = re.compile(r'^(?:default|double|retina|default size|sprites x2|\d+x|x\d+|large \(2×\)|'
                              r'(?:default|double|large|small) \(\d+px\))$', re.IGNORECASE)
KENNEY_SCALE_SUFFIX = re.compile(r'\s*\((?:2×|\d+px)\)$')
KENNEY_FRAME = re.compile(r'^(.*[a-z])(\d+)$', re.IGNORECASE)
KENNEY_EXPORT_DIRS = {'vector', 'vectors', 'svg', 'spritesheet', 'spritesheets', 'tilesheet', 'tilesheets', 'tilemap',
                      'tiled', 'construct', 'construct 2', 'construct 3', 'unity', 'godot', 'gamemaker', 'defold'}
KENNEY_PREVIEW = re.compile(r'^(?:preview|sample|thumbnail|cover)\w*\.png$', re.IGNORECASE)  # store shots at the pack root


def profile(pack_id: str) -> tuple[str, str, bool]:
    """(camera, default subkind, Kenney rules) for one pack."""
    if pack_id in PACKS:
        return (*PACKS[pack_id], False)
    if pack_id in KENNEY:
        return (*KENNEY[pack_id], True)
    raise ValueError(f'{pack_id} has no camera and subkind entry in pixel_drops.PACKS or data/kenney_2d.json')


def kenney_rel(rel: Path) -> Path:
    """The path an item is grouped by: scale folders dropped, `Glow (2×)` read as `Glow`."""
    dirs = [KENNEY_SCALE_SUFFIX.sub('', part) for part in rel.parent.parts if not KENNEY_SCALE_DIR.match(part)]
    return Path(*dirs, rel.name)


def kenney_png_files(root: Path) -> list[Path]:
    files = [path for path in png_files(root) if not (path.parent == root and KENNEY_PREVIEW.match(path.name))]
    kept = [path for path in files if not any(part.lower() in KENNEY_EXPORT_DIRS for part in path.relative_to(root).parts[:-1])]
    return kept or files


def slug(text: str) -> str:
    return re.sub(r'[^a-z0-9]+', '-', text.lower()).strip('-')


def words(text: str) -> str:
    """Path words for matching: camelCase split, separators to spaces, lowercase."""
    return re.sub(r'[_\-/.()\[\]]+', ' ', re.sub(r'(?<=[a-z])(?=[A-Z])', ' ', text)).lower()


def item_key(rel: Path) -> tuple[tuple[str, ...], str, int | None]:
    """(folders, name, frame number) for one PNG; files sharing folders and name are one item."""
    dirs = tuple(part for part in rel.parent.parts if part.lower() not in LAYOUT_DIRS and not SIZE_DIR.match(part))
    stem = rel.stem
    if rel.parent.name and SIZE_DIR.match(rel.parent.name) and re.fullmatch(r'[a-z]{1,2}\d+', stem, re.IGNORECASE):
        # Raven icons: 16x16/fa1000.png, 32x32/fb1000.png and 64x64/fc1000.png are one icon in three sizes.
        return dirs, f"icon {re.sub(r'^[a-z]+', '', stem, flags=re.IGNORECASE)}", None
    if GENERIC_STEM.match(stem):
        digits = re.search(r'(\d+)$', stem)
        if dirs:
            return dirs[:-1], dirs[-1], int(digits.group(1)) if digits else None
        return (), stem, None
    match = NUMBERED.match(stem)
    # `<name>_<n>` is a frame only for an animation name (`demon_idle_3`, `ogre_run_anim_f2`); `Avatars_01` is an item.
    if match and ANIM_WORDS.search(words(match.group(1))):
        return dirs, match.group(1).rstrip('_- '), int(match.group(2))
    return dirs, stem, None


def png_files(root: Path) -> list[Path]:
    return sorted(path for path in root.rglob('*') if path.is_file() and path.suffix.lower() == '.png'
                  and not any(part.lower() in SKIP_DIRS for part in path.relative_to(root).parts))


def manifest_animation(sheet: Path, root: Path) -> dict | None:
    manifest = sheet.parent / 'manifest.json'
    if not manifest.is_file():
        return None
    document = json.loads(manifest.read_text())
    if not str(document.get('schema', '')).startswith('pvfx.'):
        return None
    width, height = document['source_size']
    frames = document['frames']
    sheet_w, sheet_h, _ = png_info(sheet)
    animation = {'name': document.get('program', sheet.parent.name), 'frames': list(range(len(frames))),
                 'frame_size': {'width': width, 'height': height}}
    durations = {frame['duration']['numerator_ms'] / frame['duration'].get('denominator', 1) for frame in frames}
    if len(durations) == 1 and next(iter(durations)) > 0:
        animation['fps'] = round(1000 / next(iter(durations)), 3)
    if sheet_w % width == 0 and sheet_h % height == 0 and (sheet_w // width) * (sheet_h // height) >= len(frames):
        animation['sheets'] = [{'path': sheet.relative_to(root).as_posix(), 'frame_w': width, 'frame_h': height,
                                'cols': sheet_w // width, 'rows': sheet_h // height}]
    return animation


def measure(root: Path, name: str, members: list[tuple[Path, int | None]]) -> tuple[Path, dict | None]:
    """Primary file and the animation (or None for a still) of one item."""
    frames = sorted(((n, path) for path, n in members if n is not None), key=lambda row: (row[0], str(row[1])))
    stills = [path for path, n in members if n is None]
    sizes = {png_info(path)[:2] for _, path in frames}
    if len(frames) >= 2 and len(sizes) == 1:
        # One folder of frames per export; the other exports of the same frames are companions.
        by_folder = defaultdict(list)
        for _, path in frames:
            by_folder[path.parent].append(path)
        folder = max(by_folder, key=lambda key: (len(by_folder[key]), -len(str(key))))
        sequence = by_folder[folder]
        width, height = next(iter(sizes))
        animation = {'name': name, 'frames': list(range(len(sequence))), 'frame_size': {'width': width, 'height': height}}
        sheets = []
        for still in stills:
            sw, sh, _ = png_info(still)
            if sw % width == 0 and sh % height == 0 and (sw // width) * (sh // height) == len(sequence):
                sheets.append({'path': still.relative_to(root).as_posix(), 'frame_w': width, 'frame_h': height,
                               'cols': sw // width, 'rows': sh // height})
        if sheets:
            animation['sheets'] = sheets[:1]
            return root / sheets[0]['path'], animation
        animation['files'] = [path.relative_to(root).as_posix() for path in sequence]
        return sequence[0], animation
    # Stills: the largest file is the item; a PVFX manifest or an animation-named strip makes it an animation.
    candidates = stills or [path for _, path in frames]
    primary = max(candidates, key=lambda path: ('grid' in path.relative_to(root).parts,
                                                 png_info(path)[0] * png_info(path)[1], -len(str(path))))
    animation = manifest_animation(primary, root)
    if animation:
        return primary, animation
    width, height, _ = png_info(primary)
    if ANIM_WORDS.search(words(primary.relative_to(root).as_posix())) and height <= 256 and width % height == 0 and width // height >= 2:
        return primary, {'name': name, 'frames': list(range(width // height)), 'frame_size': {'width': height, 'height': height},
                         'sheets': [{'path': primary.relative_to(root).as_posix(), 'frame_w': height, 'frame_h': height,
                                     'cols': width // height, 'rows': 1}]}
    return primary, None


def subkind_of(text: str, default: str) -> str:
    for subkind, pattern in SUBKIND_WORDS:
        if re.search(pattern, text):
            return subkind
    return default


def objects_of(name: str) -> list[str]:
    seen = []
    for word in words(name).split():
        if (len(word) > 2 and re.fullmatch(r'[a-z][a-z0-9-]*', word)
                and not re.fullmatch(r'f\d+|anim|png|free|v\d.*', word) and word not in seen):
            seen.append(word)
    return seen[:6]


def build_cards(root: Path, collection: dict) -> list[dict]:
    pack, version = collection['id'].rsplit('@', 1)
    pack_id = pack.split(':', 1)[1]
    view, default_subkind, kenney = profile(pack_id)
    pixel_art = pack_id == NB3 or collection.get('describe', {}).get('style_family') == 'pixel-art'
    groups = defaultdict(list)
    for path in (kenney_png_files(root) if kenney else png_files(root)):
        rel = kenney_rel(path.relative_to(root)) if kenney else path.relative_to(root)
        dirs, name, number = item_key(rel)
        if kenney and number is not None and GENERIC_STEM.match(rel.stem) and not ANIM_WORDS.search(words(rel.as_posix())):
            number = None  # Kenney's Tiles/tile_0042.png: one tile set with every tile as a companion
        elif kenney and number is None and (frame := KENNEY_FRAME.match(name)) and ANIM_WORDS.search(words(frame.group(1))):
            name, number = frame.group(1).rstrip('_- '), int(frame.group(2))  # zombie_walk2.png: frame 2 of zombie_walk
        groups[(dirs, name)].append((path, number))
    for (dirs, name), members in list(groups.items()):
        # Numbered files of different sizes (Tiny Swords Deco/01.png..17.png) or whole sheets over 512 px
        # both ways (bdragon's Part 17/825.png is 640x576) are separate items, not frames.
        sizes = {png_info(path)[:2] for path, number in members if number is not None}
        if len(sizes) > 1 or (sizes and min(next(iter(sizes))) > 512):
            del groups[(dirs, name)]
            for path, number in members:
                groups[(dirs, name if number is None else f'{name} {number:02d}')].append((path, None))
    cards, used = [], set()
    for (dirs, name), members in sorted(groups.items()):
        primary, animation = measure(root, name, members)
        if pack_id == NB3:
            primary = next((path for path, _ in members if path.relative_to(root).parts[-4:-1]
                            == ('mannequins', 'studio_64', 'topdown4') and path.name in ('walk.png', 'idle.png')), primary)
            animation = None
        rel = primary.relative_to(root)
        if (pack_id == NB3 and rel.parts[-4:-1] == ('mannequins', 'studio_64', 'topdown4')
                and rel.name in ('walk.png', 'idle.png')):
            # NB3's 64px sheets have eight frames across and S/E/N/W rows, not two square frames.
            animation = None
            if png_info(primary)[:2] == (512, 256):
                animation = {'name': name, 'frames': list(range(8)), 'directions': ['S', 'E', 'N', 'W'],
                             'frame_size': {'width': 64, 'height': 64},
                             'sheets': [{'path': rel.as_posix(), 'frame_w': 64, 'frame_h': 64, 'cols': 8, 'rows': 4}]}
        rel_words = words('/'.join((*dirs[1:], name)))  # the top folder is the vendor's wrapper ('…Tileset II v1.7')
        base = slug('-'.join((*dirs[-2:], name))) or 'item'
        ident, n = base, 2
        while ident in used:
            ident, n = f'{base}-{n}', n + 1
        used.add(ident)
        width, height, alpha = png_info(primary)
        others = sorted({path for path, _ in members} - {primary}, key=lambda path: path.relative_to(root).as_posix())
        files = [source(root, primary, True), *(source(root, path) for path in others)]
        subkind = subkind_of(rel_words, default_subkind)
        item_view = view
        if pack_id == NB3 and ('topdown4' in rel.parts or ('mannequins_3x2' in rel.parts
                and re.fullmatch(r'ref2_walk_[SEN]_3x2\.png', rel.name))):
            item_view = 'topdown'
        sprite = {'drawn_view': item_view}
        if animation:
            sprite['animations'] = [animation]
            if animation.get('directions') and animation.get('sheets'):
                sprite['directions'] = animation['directions']
                sprite['sheet'] = {key: animation['sheets'][0][key] for key in ('frame_w', 'frame_h', 'cols', 'rows')}
        title = re.sub(r'[_\-]+', ' ', name).strip() or ident
        owner = [part for part in dirs[1:] if part.lower() != 'variants'][-1:]  # 'Walk' -> 'CaveLion2 Walk'
        if owner and words(owner[0]).strip() not in words(name):
            title = f"{re.sub(r'[_-]+', ' ', owner[0]).strip()} {title}"
        objects = objects_of(title) or [default_subkind]
        if pack_id == 'ansimuz-gothicvania-legacy' and 'TinyRPG' in primary.relative_to(root).parts:
            sprite['drawn_view'] = 'topdown'
        cards.append({'schema': collection['schema'], 'vocab': collection['vocab'],
                      'id': f'{pack}/{ident}@{version}', 'card_type': 'asset', 'status': 'measured',
                      'title': title, 'kind': 'ui' if subkind in UI_SUBKINDS else 'sprite', 'subkind': subkind,
                      'collection': collection['id'], 'describe': {'objects': objects},
                      'source': {'files': files, 'content_hash': files[0]['sha256']},
                      'image': {'width_px': width, 'height_px': height, 'has_alpha': alpha, 'pixel_art': pixel_art},
                      **({} if subkind in UI_SUBKINDS and not animation else {'sprite': sprite}),
                      'provenance': {'*': {'by': 'code', 'tool': TOOL, 'at': NOW,
                                           'input': 'PNG headers, file and folder names, PVFX manifests'}}})
    if pack_id == NB3 and not cards:
        raise ValueError('no NB3 item cards generated; existing cards left untouched')
    return cards


def main(argv=None) -> int:
    """Card packs whose collection card already exists (their rights stay as intake wrote them) and draw a contact page."""
    import build_collection_cards as builder
    import drop_contact_sheets
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument('packs', nargs='*', help='pack ids (default: every installed pack in PACKS)')
    parser.add_argument('--root', type=Path, default=REPO / 'assets-local')
    parser.add_argument('--dry-run', action='store_true')
    args = parser.parse_args(argv)
    failed = 0
    packs = args.packs or [pid for pid in sorted(PACKS) if (args.root / 'packs' / pid).exists()]
    for pack_id in packs:
        pack = args.root / 'packs' / pack_id
        try:
            collection = json.loads((pack / 'collection.card.json').read_text())
            if collection['id'].rsplit('@', 1)[0].split(':', 1)[-1] != pack_id:
                raise ValueError('collection does not belong to the requested pack')
            if pack_id == NB3:
                if collection.get('status') == 'rejected':
                    raise ValueError('NB3 collection is rejected')
                manifest = json.loads((pack / 'pack.json').read_text())
                license_id = builder.license_row(manifest.get('license'), builder.load_table())['id']
                builder.collection_card_safety.check_nb3_pack(pack, manifest, collection, license_id)
            cards = builder.preserve_item_locks(pack, build_cards(pack / collection['collection_info']['version'] / 'extracted', collection))
        except (OSError, ValueError, KeyError) as error:
            failed += 1
            print(f'{pack_id}: {error}; nothing written')
            continue
        documents = {f'{pack_id}::{i}': card for i, card in enumerate(cards)}
        if pack_id == NB3:
            documents[pack_id] = collection
        failures = builder.validate(documents)
        if failures:
            failed += 1
            print(f'{pack_id}: {len(failures)} invalid cards, nothing written; first: {next(iter(failures.values()))[0]}')
            continue
        kinds = defaultdict(int)
        for card in cards:
            kinds[f"{card['kind']}/{card['subkind']}"] += 1
        animated = sum(1 for card in cards if card.get('sprite', {}).get('animations'))
        if not args.dry_run:
            smallscaleint.write_cards(pack, cards)
            drop_contact_sheets.write(pack)
        print(f'{pack_id}: {len(cards)} cards ({animated} animated) ' + ', '.join(f'{k} {n}' for k, n in sorted(kinds.items())))
    return 1 if failed else 0


if __name__ == '__main__':
    sys.exit(main())
