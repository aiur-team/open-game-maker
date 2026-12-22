/*
 * The five games' editors as the approved Editor v2 boards draw them (docs/design/ux-canvas/project/V2*.dc.html), with
 * docs/research/2026-12-12-editor-v2 on `research` for the chips no board opens. They prove the contract can say all
 * of it; the games' own declarations are open-games work (#3021). Item ids, ranges and `data` here are examples.
 */
export type Outline = { categories: Record<string, unknown>[]; controls: Record<string, unknown>[] };

const slug = (label: string) => label.toLowerCase().replaceAll(/[^a-z0-9]+/g, '-');
const items = (...labels: string[]) => labels.map((label) => ({ id: slug(label), label }));
const options = (...labels: string[]) => labels.map((label) => ({ value: slug(label), label }));

const toggle = { kind: 'toggle' };
const slider = (min: number, max: number, unit?: string, step?: number) => ({ kind: 'slider', min, max, unit, step });
const choice = (...labels: string[]) => ({ kind: 'choice', options: options(...labels) });
const track = { kind: 'asset', assetKind: 'music' };
const tracks = { ...track, list: true };
const sound = { kind: 'asset', assetKind: 'sfx' };

const pick = (name: string) => ({ id: `t1:example-pack/${name}@1` });
/** One declared control: the design document's own value, which a category names by id. */
const control = (id: string, label: string, widget: object, value: unknown, more: object = {}) => {
  return { id, label, scope: 'global', path: `/globals/${id}`, widget, default: value, ...more };
};

const kenney = (kind: string) => ({ path: ['visual', 'lowpoly', 'kenney-colormap', kind] });
const mechanics = items('Spike trap', 'Spike block', 'Saw', 'Bomb', 'Lever', 'Pressure plate', 'Barred gate');
const facing = { id: 'facing', label: 'Facing', ...choice('N', 'E', 'S', 'W'), default: 's' };
const breakable = { id: 'breakable', label: 'Breakable', ...toggle, default: false };

const goblinCellar: Outline = {
  categories: [
    {
      id: 'arena',
      label: 'Arena',
      icon: 'swords-crossed',
      screenshot: 'media/editor/arena.jpg',
      canvas: 'arena',
      subcategories: [
        {
          id: 'monsters',
          label: 'Monsters',
          icon: 'monster',
          kind: 'assets',
          items: [
            { id: 'scout', label: 'Goblin Scout', asset: pick('goblin-scout').id, data: { level: 1 } },
            { id: 'brute', label: 'Goblin Brute', asset: pick('goblin-brute').id, data: { level: 3 } },
            { id: 'chief', label: 'Goblin Chief', asset: pick('goblin-chief').id, data: { level: 5 } },
          ],
          catalogue: kenney('monsters'),
          fields: [
            facing,
            { id: 'level', label: 'Enemy level', ...slider(1, 5), default: 1 },
            { id: 'patrol', label: 'Patrol', ...toggle, default: false },
            { id: 'drops', label: 'Drops', kind: 'tags', options: options('Coin', 'Potion', 'Key'), default: ['coin'] },
            { id: 'attack', label: 'Attack', kind: 'asset', assetKind: 'animation' },
          ],
        },
        {
          id: 'items',
          label: 'Items',
          icon: 'flask',
          kind: 'assets',
          items: items('Potion', 'Coin', 'Chest', 'Key', 'Crate'),
          catalogue: kenney('items'),
        },
        {
          id: 'environment',
          label: 'Environment',
          icon: 'bricks',
          kind: 'group',
          subcategories: [
            { id: 'walls', label: 'Walls', kind: 'assets', items: items('Wall', 'Floor', 'Doorway', 'Dig a hole') },
            { id: 'set-dressing', label: 'Set dressing', kind: 'assets', catalogue: kenney('environment') },
          ],
        },
        { id: 'mechanics', label: 'Mechanics', icon: 'spikes', kind: 'assets', items: mechanics },
      ],
      settings: {
        controls: ['enemies.ai', 'enemies.quickspawn', 'combat.damage', 'combat.hitstop', 'boss.shield'],
      },
    },
    {
      id: 'map',
      label: 'Map',
      icon: 'map-folded',
      screenshot: 'media/editor/map.jpg',
      canvas: 'scene',
      subcategories: [
        {
          id: 'scenes',
          label: 'Scenes',
          kind: 'scenes',
          pool: { label: 'Dungeon pool', note: 'Floors 1–9' },
          fields: [
            { id: 'type', label: 'Type', ...choice('Room', 'Dressing', 'Start'), default: 'room' },
            { id: 'theme', label: 'Theme', ...choice('Cave', 'Crypt', 'Mine'), default: 'cave' },
            { id: 'floors', label: 'Floors', kind: 'range', min: 1, max: 9, default: [2, 3] },
            { id: 'chance', label: 'How often', ...slider(0, 100, '%', 5), default: 35 },
          ],
        },
        {
          id: 'floors-walls',
          label: 'Floors & walls',
          kind: 'assets',
          items: items('Floor', 'Wall', 'Doorway', 'Dig a hole'),
          brush: true,
        },
        {
          id: 'set-dressing',
          label: 'Set dressing',
          kind: 'group',
          subcategories: [
            { id: 'cave', label: 'Cave', kind: 'assets', items: items('Boulders', 'Standing stones', 'Mushrooms') },
            {
              id: 'crypt',
              label: 'Crypt',
              kind: 'assets',
              items: items('Gravestone', 'Round stone', 'Iron fence'),
              catalogue: { ...kenney('environment'), packs: ['kenney-graveyard-kit'] },
              fields: [breakable],
            },
            { id: 'mine', label: 'Mine', kind: 'assets', items: items('Rails', 'Cart', 'Timber poles', 'Crystals') },
            { id: 'decor', label: 'Decor', kind: 'assets', items: items('Torch', 'Table', 'Chair', 'Pot', 'Rocks') },
          ],
        },
        { id: 'mechanics', label: 'Mechanics', kind: 'assets', items: mechanics },
        {
          id: 'interactables',
          label: 'Interactables',
          kind: 'assets',
          items: items('Crate', 'Crate with bottles'),
          fields: [breakable],
        },
        {
          id: 'start-area',
          label: 'Start area',
          kind: 'group',
          subcategories: ['Forest', 'Island', 'Desert', 'Swamp', 'Snowy pass', 'Graveyard'].map((label) => {
            return { id: slug(label), label, kind: 'assets', catalogue: kenney('environment') };
          }),
        },
      ],
      settings: { controls: ['editor.floors', 'editor.floor', 'scenes.chance'] },
    },
    {
      id: 'sound',
      label: 'Sound',
      icon: 'music-note',
      subcategories: [
        {
          id: 'music',
          label: 'Music',
          kind: 'controls',
          controls: ['music.floors', 'music.boss', 'music.menus'],
        },
        { id: 'effects', label: 'Effects', kind: 'controls', controls: ['sfx.sword', 'sfx.hurt', 'sfx.button'] },
      ],
      settings: { controls: ['volume.music', 'volume.effects'] },
    },
  ],
  controls: [
    control('enemies.ai', 'Enemy AI', toggle, true),
    control('enemies.quickspawn', 'Quick spawn', slider(1, 5), 3),
    control('combat.damage', 'Damage', slider(0.5, 3, '×', 0.1), 1),
    control('combat.hitstop', 'Hit-stop', slider(0, 200, 'ms', 10), 60),
    control('boss.shield', 'Shield window', slider(0, 5, 's', 0.5), 2),
    control('editor.floors', 'Floors', { kind: 'count', min: 1, max: 9, semantics: 'param' }, 5),
    control('editor.floor', 'Floor shown', slider(1, 9), 2),
    control('scenes.chance', 'Scenes', slider(0, 3, '×', 0.5), 1),
    control('music.floors', 'Floors', tracks, [pick('dark-whispers'), pick('cave-of-the-dwarf')], {
      help: 'Shuffled · floors 1–8',
    }),
    control('music.boss', 'Boss floor', track, pick('cursed-kingdoms')),
    control('music.menus', 'Menus', track, pick('a-moment-of-reflection')),
    control('sfx.sword', 'Sword', sound, pick('sword'), { group: 'Combat' }),
    control('sfx.hurt', 'Hurt', sound, pick('hurt'), { group: 'Characters' }),
    control('sfx.button', 'Button', sound, pick('button'), { group: 'Menus' }),
    control('volume.music', 'Music', slider(0, 100, '%'), 80),
    control('volume.effects', 'Effects', slider(0, 100, '%'), 80),
  ],
};

const blobsVsBlocks: Outline = {
  categories: [
    {
      id: 'rules',
      label: 'Rules',
      icon: 'dice',
      subcategories: [
        { id: 'modes', label: 'Modes', kind: 'controls', controls: ['match.mode'] },
        { id: 'opponents', label: 'Opponents', kind: 'controls', controls: ['cpu.level', 'cpu.board'] },
      ],
      settings: { controls: ['match.dropspeed', 'match.garbage', 'match.hold', 'match.countdown'] },
    },
    {
      id: 'sound',
      label: 'Sound',
      icon: 'music-note',
      subcategories: [
        {
          id: 'music',
          label: 'Music',
          kind: 'controls',
          controls: ['music.battle', 'music.match', 'music.menus'],
        },
        { id: 'effects', label: 'Effects', kind: 'controls', controls: ['sfx.chain'] },
      ],
      settings: { controls: ['volume.music', 'volume.effects', 'volume.voice'] },
    },
  ],
  controls: [
    control('match.mode', 'Mode', choice('Blobs', 'Blocks', 'Both'), 'both'),
    control('cpu.level', 'CPU level', slider(1, 10), 5),
    control('cpu.board', 'CPU board size', slider(6, 12), 8),
    control('match.dropspeed', 'Drop speed', slider(0.5, 3, '×', 0.1), 1),
    control('match.garbage', 'Garbage', toggle, true),
    control('match.hold', 'Hold slot', toggle, true),
    control('match.countdown', 'Countdown', choice('Numbers', 'Ready go'), 'numbers'),
    control('music.battle', 'Battle', tracks, [pick('back-into-action'), pick('enemy-ahead')], {
      help: 'Shuffled · one per battle',
    }),
    control('music.match', 'Match', track, pick('cave-of-the-dwarf')),
    control('music.menus', 'Menus', track, pick('a-place-to-rest')),
    control('sfx.chain', 'Chain', sound, pick('chain'), { group: 'Match' }),
    control('volume.music', 'Music', slider(0, 100, '%'), 80),
    control('volume.effects', 'Effects', slider(0, 100, '%'), 80),
    control('volume.voice', 'Voice', slider(0, 100, '%'), 80),
  ],
};

const smallScale = (kind: string) => ({ path: ['visual', 'pixel', 'smallscaleint', kind] });

const duskHelm: Outline = {
  categories: [
    {
      id: 'arena',
      label: 'Arena',
      icon: 'swords-crossed',
      screenshot: 'media/editor/arena.png',
      canvas: 'arena',
      subcategories: [
        {
          id: 'monsters',
          label: 'Monsters',
          icon: 'monster',
          kind: 'assets',
          items: items('Goblin', 'Skeleton', 'Cave goblin', 'Final boss'),
          catalogue: smallScale('monsters'),
          fields: [
            facing,
            { id: 'level', label: 'Level', ...slider(1, 20), default: 1 },
            { id: 'stars', label: 'Elite stars', ...slider(0, 3), default: 0 },
          ],
        },
        { id: 'heroes', label: 'Heroes', kind: 'assets', items: items('Warrior', 'Wizard', 'Ranger') },
        { id: 'items', label: 'Items', icon: 'flask', kind: 'assets', catalogue: smallScale('items') },
        {
          id: 'environment',
          label: 'Environment',
          icon: 'bricks',
          kind: 'group',
          subcategories: ['Cliffs', 'Ruins', 'Foliage', 'Set dressing'].map((label) => {
            return { id: slug(label), label, kind: 'assets', catalogue: smallScale('environment') };
          }),
        },
      ],
      settings: { controls: ['hero.speed', 'hero.roll', 'effects.poison', 'enemies.ai'] },
    },
    {
      id: 'map',
      label: 'Map',
      icon: 'map-folded',
      canvas: 'scene',
      subcategories: [
        {
          id: 'scenes',
          label: 'Scenes',
          kind: 'scenes',
          pool: { label: 'Area pool' },
          fields: [
            { id: 'area', label: 'Area', ...choice('Town', 'Fields', 'Forest', 'Cave', 'Crypt'), default: 'cave' },
          ],
        },
        {
          id: 'ground-cliffs',
          label: 'Ground & cliffs',
          kind: 'assets',
          items: items('Granite', 'Sandstone', 'Slate', 'Turf'),
          brush: true,
        },
        ...['Walls & ruins', 'Trees & foliage', 'Set dressing', 'Camps'].map((label) => {
          return { id: slug(label), label, kind: 'assets', catalogue: smallScale('environment') };
        }),
      ],
      settings: { controls: ['map.radius'] },
    },
    {
      id: 'visuals',
      label: 'Visuals',
      icon: 'sun',
      subcategories: [
        { id: 'lighting', label: 'Lighting', kind: 'controls', controls: ['light.preset', 'light.godrays'] },
        { id: 'effects', label: 'Effects', kind: 'controls', controls: ['look.particles', 'look.blur'] },
        { id: 'finish', label: 'Finish', kind: 'controls', controls: ['look.finish'] },
      ],
    },
    {
      id: 'run',
      label: 'Run',
      icon: 'route',
      subcategories: [
        { id: 'difficulty', label: 'Difficulty', kind: 'controls', controls: ['run.difficulty'] },
        { id: 'progression', label: 'Progression', kind: 'controls', controls: ['run.xp', 'run.maxlevel'] },
      ],
      settings: { controls: ['run.start', 'run.godmode'], actions: [{ id: 'run.new', label: 'New run' }] },
    },
    {
      id: 'sound',
      label: 'Sound',
      icon: 'music-note',
      subcategories: [
        { id: 'music', label: 'Music', kind: 'controls', controls: ['music.town', 'music.fields'] },
        { id: 'effects', label: 'Effects', kind: 'controls', controls: ['sfx.roll'] },
      ],
    },
  ],
  controls: [
    control('hero.speed', 'Move speed', slider(0.5, 2, '×', 0.1), 1),
    control('hero.roll', 'Roll speed', slider(0.5, 2, '×', 0.1), 1),
    control('effects.poison', 'Poison', slider(0, 10, 's'), 4),
    control('enemies.ai', 'Enemy AI', toggle, true),
    control('map.radius', 'Loading distance', slider(1, 5), 2),
    control('light.preset', 'Light', choice('Dusk', 'Night', 'Dawn'), 'dusk'),
    control('light.godrays', 'God rays', toggle, true),
    control('look.particles', 'Particles', toggle, true),
    control('look.blur', 'Blur', slider(0, 100, '%'), 20),
    control('look.finish', 'Finish', choice('Crisp', 'Soft'), 'crisp'),
    control('run.difficulty', 'Difficulty', choice('Easy', 'Medium', 'Hard'), 'medium'),
    control('run.xp', 'XP per level', slider(50, 500), 100),
    control('run.maxlevel', 'Highest level', slider(5, 50), 20),
    control('run.start', 'Start at', choice('Town', 'Fields', 'Forest', 'Crypt', 'Final boss'), 'town'),
    control('run.godmode', 'God mode', toggle, false),
    control('music.town', 'Town', track, pick('town')),
    control('music.fields', 'Fields', tracks, [pick('fields')], { help: 'Shuffled' }),
    control('sfx.roll', 'Roll', sound, pick('roll'), { group: 'Characters' }),
  ],
};

/** The stats of the picked enemy: each card brings its own in `data`. */
const stats = [
  { id: 'health', label: 'Health', ...slider(1, 200), default: 12 },
  { id: 'damage', label: 'Damage', ...slider(0, 20), default: 2 },
  { id: 'speed', label: 'Speed', ...slider(0.5, 3, '×', 0.5), default: 1 },
  { id: 'count', label: 'How many', ...slider(1, 5), default: 3 },
];

const houseOfLoki: Outline = {
  categories: [
    {
      id: 'arena',
      label: 'Arena',
      icon: 'swords-crossed',
      subcategories: [
        {
          id: 'enemies',
          label: 'Enemies',
          icon: 'monster',
          kind: 'test',
          items: [
            { id: 'slime', label: 'Slime' },
            { id: 'goblin', label: 'Goblin', data: { health: 18, damage: 3 } },
            { id: 'mage', label: 'Mage', data: { health: 10, damage: 5 } },
          ],
          fields: stats,
        },
        {
          id: 'bosses',
          label: 'Bosses',
          icon: 'monster',
          kind: 'test',
          items: [{ id: 'first-boss', label: 'First boss', data: { health: 120, damage: 8, count: 1 } }],
          fields: stats,
        },
      ],
    },
    {
      id: 'tuning',
      label: 'Tuning',
      icon: 'sliders',
      subcategories: [
        {
          id: 'run',
          label: 'Run',
          kind: 'controls',
          controls: ['tuning.difficulty', 'tuning.startfloor', 'tuning.bossesonly'],
          actions: [
            { id: 'tuning.clearsave', label: 'Clear save' },
            { id: 'tuning.newrun', label: 'New run' },
          ],
        },
        {
          id: 'cheats',
          label: 'Cheats',
          kind: 'controls',
          controls: ['tuning.autoaim', 'tuning.godmode', 'tuning.maxstats'],
        },
      ],
    },
    {
      id: 'sound',
      label: 'Sound',
      icon: 'music-note',
      subcategories: [
        { id: 'music', label: 'Music', kind: 'controls', controls: ['volume.music'] },
        { id: 'effects', label: 'Effects', kind: 'controls', controls: ['volume.effects'] },
      ],
    },
  ],
  controls: [
    control('tuning.difficulty', 'Difficulty', choice('Easy', 'Normal', 'Hard'), 'normal'),
    control('tuning.startfloor', 'Start floor', slider(1, 5), 1),
    control('tuning.bossesonly', 'Bosses only', toggle, false),
    control('tuning.autoaim', 'Auto-aim', toggle, false),
    control('tuning.godmode', 'God mode', toggle, false),
    control('tuning.maxstats', 'Max stats', toggle, false),
    control('volume.music', 'Music', slider(0, 100, '%'), 80),
    control('volume.effects', 'Effects', slider(0, 100, '%'), 80),
  ],
};

/** The boards open only its Sound. */
const restoreBound: Outline = {
  categories: [
    {
      id: 'arena',
      label: 'Arena',
      icon: 'swords-crossed',
      canvas: 'arena',
      subcategories: [{ id: 'monsters', label: 'Monsters', icon: 'monster', kind: 'assets', items: items('Rat') }],
    },
    {
      id: 'map',
      label: 'Map',
      icon: 'map-folded',
      canvas: 'scene',
      subcategories: [{ id: 'scenes', label: 'Scenes', kind: 'scenes', pool: { label: 'Rooms' } }],
    },
    {
      id: 'sound',
      label: 'Sound',
      icon: 'music-note',
      subcategories: [
        { id: 'music', label: 'Music', kind: 'controls', controls: ['music.towns', 'music.battles'] },
        { id: 'effects', label: 'Effects', kind: 'controls', controls: ['sfx.door'] },
      ],
      settings: { controls: ['volume.music'] },
    },
  ],
  controls: [
    control('music.towns', 'Towns', tracks, [pick('a-moment-of-reflection'), pick('a-place-to-rest')], {
      help: 'Shuffled',
    }),
    control('music.battles', 'Battles', track, pick('enemy-ahead')),
    control('sfx.door', 'Door', sound, pick('door'), { group: 'Towns' }),
    control('volume.music', 'Music', slider(0, 100, '%'), 80),
  ],
};

export const outlines: Record<string, Outline> = {
  'Goblin Cellar': goblinCellar,
  'Blobs VS Blocks': blobsVsBlocks,
  'Dusk Helm': duskHelm,
  'The House of Loki': houseOfLoki,
  RestoreBound: restoreBound,
};
