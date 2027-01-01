import type { AppFixture } from './parity-app-logo.js';
import {
  asset,
  control,
  gameEditor,
  items,
  options,
  pick,
  rest,
  slider,
  timeout,
  type BoardGame,
} from './parity-app-editor-game.js';

type Page = Parameters<AppFixture['arrive']>[0];
const music = { kind: 'asset', assetKind: 'music' };

/** The editor that V2CellarArena.dc.html and the boards beside it draw for Goblin Cellar. */
const manifest = {
  id: 'cellar',
  sdk: '^1.0.0',
  title: 'Goblin Cellar',
  inputs: { actions: {} },
  presentation: { orientation: 'any', minLogical: { w: 100, h: 60 }, fit: 'responsive' },
  view: 'iso',
  dimension: '3d',
  capabilities: [],
  palette: { categories: [], items: [] },
  tools: ['select', 'place'],
  gizmos: { 'goblin-brute': ['rotateYaw'] },
  grid: { size: 1, units: 'tile' },
  saves: false,
  overrides: { aliases: {}, retired: [] },
  editorCategories: [
    {
      ...{ id: 'arena', label: 'Arena', icon: 'swords-crossed', screenshot: 'media/editor/arena.jpg', canvas: 'arena' },
      subcategories: [
        {
          ...{ id: 'monsters', label: 'Monsters', icon: 'monster', kind: 'assets' },
          items: ['Scout', 'Brute', 'Chief'].map((name) => ({
            id: name.toLowerCase(),
            label: `Goblin ${name}`,
            asset: pick(`goblin-${name.toLowerCase()}`),
            thumbnail: `media/editor/goblin-${name.toLowerCase()}.png`,
          })),
          catalogue: { path: ['visual', 'lowpoly', 'kenney-colormap', 'monsters'] },
          /* What V2CellarArenaDesktop.dc.html says of its Goblin Brute. */
          fields: [
            { id: 'facing', label: 'Facing', kind: 'choice', options: options('N', 'E', 'S', 'W'), default: 's' },
            { ...{ id: 'level', label: 'Enemy level', default: 3 }, ...slider(1, 5) },
            { id: 'patrol', label: 'Patrol', kind: 'toggle', default: false },
            {
              ...{ id: 'drops', label: 'Drops', kind: 'tags', options: options('Coin', 'Potion') },
              default: ['coin', 'potion'],
            },
          ],
        },
        { id: 'items', label: 'Items', icon: 'flask', kind: 'assets', items: items('Potion', 'Coin') },
        { id: 'environment', label: 'Environment', icon: 'bricks', kind: 'assets', items: items('Wall', 'Floor') },
        { id: 'mechanics', label: 'Mechanics', icon: 'spikes', kind: 'assets', items: items('Saw', 'Lever') },
      ],
      settings: {
        controls: ['enemies.ai', 'enemies.quickspawn', 'combat.damage', 'combat.hitstop', 'boss.shield'],
      },
    },
    {
      ...{ id: 'map', label: 'Map', icon: 'map-folded', screenshot: 'media/editor/map.jpg', canvas: 'scene' },
      /* V2SettingsMap.dc.html. */
      subcategories: [
        { id: 'scenes', label: 'Scenes', kind: 'scenes', pool: { label: 'Dungeon pool', note: 'Floors 1–9' } },
        ...items('Floors and walls', 'Set dressing', 'Mechanics', 'Interactables', 'Start area').map((chip) => ({
          ...{
            ...chip,
            label: chip.label.replace('and', '&'),
            kind: 'assets',
            items: [{ id: `${chip.id}-1`, label: chip.label }],
          },
        })),
      ],
      settings: { controls: ['map.floors', 'map.shown', 'map.scenes', 'map.torches'] },
    },
    {
      ...{ id: 'sound', label: 'Sound', icon: 'music-note' },
      subcategories: [
        { id: 'music', label: 'Music', kind: 'controls', controls: ['music.floors', 'music.boss', 'music.menus'] },
        { id: 'effects', label: 'Effects', kind: 'controls', controls: ['sfx.sword'] },
      ],
      settings: { controls: ['volume.music'] },
    },
  ],
  controls: [
    control('enemies.ai', 'Enemy AI', { kind: 'toggle' }, true),
    control('enemies.quickspawn', 'Quick spawn', slider(1, 5), 3),
    control('combat.damage', 'Damage', slider(0, 2.5, '×', 0.1), 1),
    control('combat.hitstop', 'Hit-stop', slider(0, 200, 'ms', 10), 60),
    control('boss.shield', 'Shield window', slider(0, 5, 's', 0.5), 2),
    control(
      'music.floors',
      'Floors',
      { ...music, list: true },
      ['dark-whispers', 'twilight-sanctuary', 'cave-of-the-dwarf'].map((name) => ({ id: pick(name) })),
      'Shuffled · floors 1–8',
    ),
    control('music.boss', 'Boss floor', music, { id: pick('cursed-kingdoms') }),
    control('music.menus', 'Menus', music, { id: pick('a-moment-of-reflection') }),
    control('sfx.sword', 'Sword', { kind: 'asset', assetKind: 'sfx' }, { id: pick('sword') }),
    control('map.floors', 'Floors', slider(-6, 14), 5),
    control('map.shown', 'Floor shown', slider(1, 5), 2),
    control('map.scenes', 'Scenes', slider(0, 2, '×', 0.1), 1),
    { ...control('map.torches', 'Torches', { kind: 'toggle' }, true), scope: 'instance', path: '/props/map.torches' },
    control('volume.music', 'Music', slider(0, 100, '%'), 80),
  ],
};

/** V2CellarSound.dc.html's tracks. A letter of the last text is the height of one bar of the board's wave. */
const track = (title: string, durationSeconds: number, picture: string, wave: string) => {
  const name = title.toLowerCase().replaceAll(' ', '-');
  return {
    ...asset(pick(name), title, 'music', {
      thumb: `/api/catalog/blobs/${picture}${picture}`,
      clip: `/api/catalog/media/${name}`,
    }),
    durationSeconds,
    waveform: { url: `/api/catalog/media/${name}`, peaks: [...wave].map((bar) => (bar.charCodeAt(0) - 48) / 48) },
  };
};
const catalogue = [
  ...['Scout', 'Brute', 'Chief'].map((name) => {
    const id = `goblin-${name.toLowerCase()}`;
    return asset(pick(id), `Goblin ${name}`, 'model', { thumb: `/api/catalog/media/${id}` });
  }),
  track('Dark Whispers', 236, '8bb68b5c49fdefd2815eeced5a958628', '==>;>BDMM??>FALFI[DESUD`KJNAA>AEDAEJZHBBHHLDLIF>72'),
  track(
    'Twilight Sanctuary',
    154,
    '8bb68b5c49fdefd2815eeced5a958628',
    ';FDXQ>22?V`YO22BQQ[Z:22?EQOH32FLP825G?<;ENJA@>LK92',
  ),
  track(
    'Cave of the Dwarf',
    109,
    '416a03e6b1fcdfd2bb8030559a1b8c9b',
    'QK8OP;JU<IV<N[IT]SS^SU\\ZN[SMXYRY]RY`SU[JS^KNN:=E=2',
  ),
  track(
    'Cursed Kingdoms',
    116,
    'd880a2248d3b53ca95d3a8f81c1aeb3b',
    'ZWTZQXSXYTVOVVUWUVQ`[TYQWRSTZZRZXU[TWPSUNXTWNVW\\N2',
  ),
  track(
    'A Moment of Reflection',
    130,
    'd70fe7ad0ac0974ae599ba1087e8490c',
    'K<DPPUM@B@BCE?BIBH@FTGUNJ@K`KGSMMRQXP_DEFKBAE@7322',
  ),
];

const released = { schemaVersion: 1, globals: {}, entities: {} };
/** V2SettingsArena.dc.html: two settings differ from the version players have. */
const doc = { ...released, globals: { 'combat.damage': 1.4, 'combat.hitstop': 90 } };
/* The game ends above the message bar while it runs, and its picture stays as large. */
export const filled = (width: number, height: number) =>
  `left:0;top:0;width:${width}px;height:${height}px;object-fit:cover`;
/** Goblin Cellar as V2CellarArena.dc.html and the boards beside it show it. */
export const cellar: BoardGame = {
  id: 'cellar',
  manifest,
  pictures: {
    390: { file: 'scene-390x844.jpg', css: filled(390, 844) },
    844: { file: 'scene-844x390.jpg', css: 'left:-200px;top:0;width:1044px;height:390px;object-fit:cover' },
    1440: { file: 'ev2/gc-desktop.jpg', css: filled(1440, 900) },
  },
  placed: {
    1440: {
      ...{ at: [405, 485], file: 'ev2/goblin-brute.png' },
      css: 'left:345px;bottom:400px;width:120px',
    },
  },
  design: { doc, released, overrides: ['combat.damage@global', 'combat.hitstop@global'] },
  assets: catalogue,
  media: Object.fromEntries(
    ['cat-gc-arena.jpg', 'cat-gc-map.jpg', 'goblin-scout.png', 'goblin-brute.png', 'goblin-chief.png'].map((file) => [
      file.replace('cat-gc-', ''),
      `ev2/${file}`,
    ]),
  ),
  get: {
    '/api/v1/games/cellar/editor/saved/fight': {
      saved: [{ id: 'f1', label: 'Fight 1', body: [], createdBy: 'u1', updatedAt: '2026-11-20T12:00:00.000Z' }],
    },
  },
};
/** The editor over a running game. */
export const editor = (arrive: AppFixture['arrive'], more?: Partial<BoardGame>) =>
  gameEditor({ ...cellar, ...more }, async (page) => {
    await arrive(page);
    await rest(page);
  });

export async function placeBrute(page: Page, x: number, y: number) {
  await page.locator('.ev .tiles').getByRole('button', { name: 'Goblin Brute', exact: true }).click(timeout);
  const canvas = page.getByRole('application', { name: 'Place Goblin Brute' });
  await canvas.click({ position: { x, y }, ...timeout });
  await canvas.waitFor({ state: 'detached', ...timeout });
}

/** The boards' first track is the picked one, and paused. There is no sound here, so the player only says so. */
export async function showTrack(page: Page, title: string) {
  await page.evaluate(() => {
    const say = (type: 'play' | 'pause') =>
      function (this: HTMLMediaElement) {
        Object.defineProperty(this, 'paused', { value: type === 'pause', configurable: true });
        this.dispatchEvent(new Event(type));
        return Promise.resolve();
      };
    Object.assign(HTMLMediaElement.prototype, { play: say('play'), pause: say('pause') });
  });
  for (const press of ['Play', 'Pause']) await page.getByRole('button', { name: `${press} ${title}` }).click(timeout);
  await page.getByRole('button', { name: `Play ${title}` }).waitFor(timeout);
}

const heart = (kind: 'full' | 'empty') =>
  `<svg viewBox="0 0 256 256"><path class="gc-heart-${kind}" d="M128 216S40 164 40 100a48 48 0 0 1 88-26 48 48 0 0 1 88 26c0 64-88 116-88 116Z"/></svg>`;
/** The upright board's picture has no hearts: the game writes them itself, in the room the editor leaves (#5174). */
const withHearts: Partial<BoardGame> = {
  pictures: { ...cellar.pictures, 390: { file: 'scene-390x844-edit.jpg', css: filled(390, 844) } },
  hud: {
    390: `<link rel="stylesheet" href="/frame-bootstrap/docs/design/ux-canvas/project/cellar-ui.css">
      <div class="gc-chip gc-hearts">${heart('full').repeat(4)}${heart('empty')}</div>`,
  },
};

const [arena, ...others] = manifest.editorCategories;
const [monsters, ...chips] = arena!.subcategories as { fields?: { id: string }[] }[];
/** The wide board's selected goblin has the handle that turns it, and with it the editor's own Facing. */
const turning: Partial<BoardGame> = {
  placed: { 1440: { ...cellar.placed![1440]!, at: [405, 484.5] } },
  manifest: {
    ...manifest,
    gizmos: { brute: ['rotateYaw'] },
    editorCategories: [
      {
        ...arena,
        subcategories: [{ ...monsters, fields: monsters!.fields!.filter(({ id }) => id !== 'facing') }, ...chips],
      },
      ...others,
    ],
  } as never,
};

/** The editor over a running game: its first category, another one, its settings, and everything folded away. */
export const ARENA_FIXTURES: Record<string, AppFixture> = {
  'editor-arena': editor(
    async (page) => {
      if (page.viewportSize()?.width !== 1440) return;
      /* A placed thing is the selected one, as the board's is. */
      await placeBrute(page, 405, 485);
      await page.locator('.hdl.msg').waitFor(timeout);
    },
    { ...withHearts, ...turning },
  ),
  'editor-sound': editor(async (page) => {
    await page.getByRole('button', { name: 'Sound', exact: true }).click(timeout);
    await showTrack(page, 'Dark Whispers');
  }),
  'editor-settings': editor(async (page) => {
    /* The board's Save layout has something to save. */
    await placeBrute(page, 260, 200);
    await page.getByRole('button', { name: 'Settings', exact: true }).click(timeout);
    await page.locator('.ev button:enabled', { hasText: 'Save layout' }).waitFor(timeout);
  }),
  'editor-folded': editor(async (page) => {
    for (const name of ['Collapse the categories', 'Collapse the tools', 'Collapse the panel'])
      await page.getByRole('button', { name }).click(timeout);
  }),
};
