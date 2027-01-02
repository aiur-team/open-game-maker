import { readFileSync } from 'node:fs';

import { NO_TURNS, waiting } from './parity-app-editor-game.js';
import { BoardPicture, type AppFixture } from './parity-app-logo.js';

type Page = Parameters<AppFixture['arrive']>[0];
const timeout = { timeout: 20_000 };
const id = 'g_cellar';
export const at = `/api/v1/games/${id}`;
export const boards = '/docs/design/ux-canvas/project/assets/ev2';

/** The Map category of V2ScenePool and V2SceneSettings.dc.html; the arena and the sounds have boards of their own. */
const options = (...labels: string[]) => labels.map((label) => ({ value: label.toLowerCase(), label }));
const assets = (name: string, label: string) => ({
  id: name,
  label,
  kind: 'assets',
  items: [{ id: `${name}-1`, label }],
});
const editorCategories = [
  {
    id: 'arena',
    label: 'Arena',
    icon: 'swords-crossed',
    screenshot: 'media/editor/arena.jpg',
    canvas: 'arena',
    subcategories: [assets('monsters', 'Monsters')],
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
          { id: 'type', label: 'Type', kind: 'choice', options: options('Room', 'Dressing', 'Start'), default: 'room' },
          { id: 'theme', label: 'Theme', kind: 'choice', options: options('Cave', 'Crypt', 'Mine'), default: 'cave' },
          { id: 'floors', label: 'Floors', kind: 'range', min: 1, max: 9, default: [2, 3] },
          { id: 'chance', label: 'How often', kind: 'slider', min: 0, max: 100, step: 5, unit: '%', default: 35 },
        ],
      },
      assets('floors-walls', 'Floors & walls'),
      assets('set-dressing', 'Set dressing'),
      assets('mechanics', 'Mechanics'),
      assets('interactables', 'Interactables'),
      assets('start-area', 'Start area'),
    ],
  },
  {
    id: 'sound',
    label: 'Sound',
    icon: 'music-note',
    subcategories: [{ id: 'music', label: 'Music', kind: 'controls', controls: ['music.menus'] }],
  },
];
const music = {
  id: 'music.menus',
  label: 'Menus',
  scope: 'global',
  path: '/globals/music.menus',
  widget: { kind: 'asset', assetKind: 'music' },
  default: null,
};
export const EDITOR_MANIFEST = {
  id,
  sdk: '^1.0.0',
  title: 'Goblin Cellar',
  inputs: { actions: {} },
  presentation: { orientation: 'any', minLogical: { w: 100, h: 60 }, fit: 'responsive' },
  view: 'iso',
  dimension: '3d',
  capabilities: ['live-edit'],
  palette: { categories: [], items: [] },
  controls: [music],
  editorCategories,
  tools: ['select', 'place'],
  gizmos: {},
  grid: { size: 1, units: 'tile' },
  saves: false,
  overrides: { aliases: {}, retired: [] },
};

export const REFUSED = 'door not connected';
/**
 * A game that starts and opens the editor's scenes. It draws nothing until it plays, and then `played`: what the other
 * screens show of it is the app's own.
 */
const game = (manifest: object, played: string) => `<!doctype html><meta charset="utf-8"><title>Game</title>
<body hidden>${played}</body><script>
let port, count = 0;
const envelope = (t, payload, replyTo) => JSON.stringify({ v: 1, id: 'game-' + ++count, t, payload, replyTo });
const answers = {
  'mode:edit': () => ['mode.changed', { mode: 'edit', ok: true }],
  'mode:play': () => ['mode.changed', { mode: 'play', ok: true }],
  'design.apply': ({ rev }) => ['design.applied', { rev, result: 'live' }],
  'editor.scene.load': ({ doc }) => ['editor.scene.loaded', { ok: true, refused: doc.scene === 'timber' ? '${REFUSED}' : undefined }],
};
const receive = ({ id, t, payload }) => {
  if (t === 'hello') {
    port.postMessage(envelope('ready', { protocol: 1, manifest: ${JSON.stringify(manifest)}, marks: [], screenTracking: true, sceneLoading: true, sceneFields: true, sceneTry: true }, id));
    port.postMessage(envelope('load.frame', {}));
  } else if (answers[t]) port.postMessage(envelope(...answers[t](payload), id));
  if (/^mode:/.test(t)) document.body.hidden = t !== 'mode:play';
};
addEventListener('message', ({ data, ports }) => {
  if (port || !ports[0] || typeof data !== 'string') return;
  port = ports[0];
  port.onmessage = ({ data }) => typeof data === 'string' && receive(JSON.parse(data));
  receive(JSON.parse(data));
});
const greet = () => port || (parent.postMessage(envelope('hello', { protocol: 1 }), '*'), setTimeout(greet, 100));
greet();
</script>`;

/** The boards' pictures: their size, and on V2ScenePool where they start from the middle of their cell, and how wide. */
const PICTURES = {
  floor: [180, 112, -48, -24, 96],
  'iron-fence': [143, 180, -35, -58, 70],
  'gravestone-cross': [92, 180, -30, -74, 60],
  'gravestone-round': [127, 180, -28, -56, 56],
  wall: [163, 180, -40, -58, 80],
  column: [102, 180, -25, -60, 50],
  table: [180, 149, -45, -44, 90],
  chair: [136, 180, -28, -46, 56],
  pot: [151, 180, -25, -38, 50],
};
/** A picture as the app draws one: the middle of the cell is 110 down, and a cell is 128 wide where the board's is 96. */
function sprite([name, [width, height, x, y, wide]]: [string, readonly number[]]) {
  const file = new URL(`../../../..${boards}/${name}.png`, import.meta.url);
  const place = `translate(128 110) scale(${128 / 96}) translate(${x} ${y}) scale(${wide! / width!})`;
  const picture = `data:image/png;base64,${readFileSync(file, 'base64')}`;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="256" height="200"><image transform="${place}" width="${width}" height="${height}" href="${picture}"/></svg>`;
  return [name, { facings: { E: `data:image/svg+xml;base64,${Buffer.from(svg).toString('base64')}` } }];
}
export type Piece = readonly [asset: string, x: number, y: number];
export const floor = [6, 7, 8].flatMap((x) => [6, 7, 8].map((y): Piece => ['floor', x, y]));
export const scene = (name: string, pieces: readonly Piece[]) => ({
  rev: 1,
  author: 'u1',
  sprites: Object.fromEntries(Object.entries(PICTURES).map(sprite)),
  doc: {
    schemaVersion: 1,
    game: 'goblin-cellar',
    scene: name,
    packAdapter: 'models-3d',
    bounds: { width: 16, height: 16 },
    layers: { objects: { kind: 'objects', order: 0 } },
    objects: Object.fromEntries(
      pieces.map(([asset, x, y], index) => {
        return [`piece-${index}`, { asset, layer: 'objects', pose: { x, y } }];
      }),
    ),
    hd2d: {},
  },
});
export const listed = (name: string, label: string, fields: object, more: object = {}) => ({
  id: name,
  rev: 1,
  author: 'u1',
  updatedAt: '2026-11-20T12:00:00.000Z',
  agents: {},
  name: label,
  fields,
  inPool: true,
  checked: true,
  ...more,
});
/* The boards' room, cell for cell. */
const crypt: Piece[] = [
  ...floor.filter(([, , y]) => y < 8),
  ['iron-fence', 6, 7],
  ['gravestone-round', 7, 7],
  ['gravestone-cross', 8, 6],
];

/* The boards' bar shows Minerals 62 and Gas 40. */
export const used = (source: string, usedPercent: number) => {
  return { id: source, label: source, usedPercent, resetsAt: null, basis: 'measured', observedAt: null, stale: false };
};
const design = { schemaVersion: 1, globals: {}, entities: {} };
const get = {
  [at]: { id, ownerId: 'u1', title: 'Goblin Cellar', canEdit: true, visibility: 'private', repoVisibility: 'private' },
  [`${at}/branches/main/design`]: { rev: 1, buildId: 'b_1', doc: design },
  [`${at}/branches/main/editor/baseline`]: {
    rev: 1,
    buildId: 'b_1',
    doc: design,
    overrides: [],
    released: true,
    live: null,
  },
  [`${at}/branches`]: { branches: [] },
  [`${at}/conversation/messages`]: NO_TURNS,
  [`${at}/workers`]: { workers: [] },
  /* Players have an older build, so the editor opens its own once and keeps it. */
  [`${at}/published`]: { buildId: 'b_0' },
  [`${at}/builds/b_1/design`]: { rev: 1, buildId: 'b_1', doc: design },
  [`${at}/scene-access`]: { allowed: true },
  [`${at}/editor/library`]: { groups: [], packs: [], items: [] },
  [`${at}/editor/fallback`]: { mode: 'request', palette: { categories: [], items: [] } },
  '/api/v1/jobs': { jobs: [] },
  '/api/v1/me/tasks': { tasks: [waiting], incomplete: false },
  '/api/v1/energy': {
    level: 'limited',
    preference: 'balanced',
    windows: [],
    services: [],
    sources: [used('claude:max', 38), used('fal', 60)],
  },
  [`${at}/editor/scenes`]: {
    scenes: [
      listed('crypt', 'Crypt hall', { type: 'room', theme: 'crypt', floors: [2, 3], chance: 35 }),
      listed('torch', 'Torch hall', { type: 'room', theme: 'cave', floors: [1, 4], chance: 70 }),
      listed('timber', 'Timber room', {}, { refused: REFUSED }),
    ],
  },
  /* The pictures of the category tiles. */
  '/api/v1/artifacts/media/d/g_cellar/b_1/media/editor/arena.jpg': new BoardPicture(`${boards}/cat-gc-arena.jpg`),
  '/api/v1/artifacts/media/d/g_cellar/b_1/media/editor/map.jpg': new BoardPicture(`${boards}/cat-gc-map.jpg`),
  get [`${at}/editor/scenes/crypt`]() {
    return scene('crypt', crypt);
  },
  get [`${at}/editor/scenes/torch`]() {
    return scene('torch', [...floor, ['column', 6, 6], ['column', 6, 8], ['pot', 8, 7]]);
  },
  get [`${at}/editor/scenes/timber`]() {
    return scene('timber', [...floor, ['wall', 6, 6], ['table', 7, 7], ['chair', 8, 7]]);
  },
};

/** What a screen has other than V2ScenePool. */
type Other = { manifest?: object; get?: Record<string, unknown>; played?: string };
export const editor = (
  arrive: AppFixture['arrive'],
  { manifest = EDITOR_MANIFEST, get: other = {}, played = '' }: Other = {},
): AppFixture => ({
  head: '.ogm-board.ev',
  frame: game(manifest, played),
  post: {
    /* A probe only: no call starts here. */
    '/api/v1/voice/token': { token: 't', url: 'wss://voice.invalid', expires_at: '2099-01-01T00:00:00.000Z' },
    [`${at}/play`]: { played: true },
    [`${at}/branches/main/lease`]: { token: 1, expiresAt: '2099-01-01T00:00:00.000Z' },
    [`${at}/branches/main/lease/heartbeat`]: { token: 1, expiresAt: '2099-01-01T00:00:00.000Z' },
    [`${at}/saves/lease`]: { token: 1, expiresAt: '2099-01-01T00:00:00.000Z' },
  },
  streams: { [`${at}/branches/main/transactions`]: [] },
  get: Object.defineProperties(
    {},
    { ...Object.getOwnPropertyDescriptors(get), ...Object.getOwnPropertyDescriptors(other) },
  ),
  arrive,
});
export const button = (page: Page, name: string) =>
  page.getByRole('button', { name, exact: true }).filter({ visible: true }).first();

/** A game's editor at its scenes, with one of them open on the canvas. */
export const EDITOR_FIXTURES: Record<string, AppFixture> = {
  'editor-scenes': editor(async (page) => {
    await page.locator('.ab-art canvas').nth(2).waitFor(timeout);
    await page.mouse.move(0, 0);
  }),
  'editor-scene-settings': editor(async (page) => {
    await button(page, 'Settings').click(timeout);
    await page.getByRole('switch', { name: 'In the pool' }).waitFor(timeout);
    await page.mouse.move(0, 0);
  }),
};
