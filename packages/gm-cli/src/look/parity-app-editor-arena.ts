import { BoardPicture, type AppFixture } from './parity-app-logo.js';

type Page = Parameters<AppFixture['arrive']>[0];
const timeout = { timeout: 10_000 };
const BOARDS = '/docs/design/ux-canvas/project/assets';
const BUILD = 'b_01BX5ZZKBKACTAV9WEVGEMMVRZ';

async function rest(page: Page) {
  await page.mouse.move(0, 0);
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
}

const pick = (name: string) => `t1:example-pack/${name}@1`;
const items = (...labels: string[]) => labels.map((label) => ({ id: label.toLowerCase().replaceAll(' ', '-'), label }));
const options = (...labels: string[]) => labels.map((label) => ({ value: label.toLowerCase(), label }));
const slider = (min: number, max: number, unit?: string, step?: number) => ({ kind: 'slider', min, max, unit, step });
const control = (id: string, label: string, widget: object, value: unknown, help?: string) => ({
  ...{ id, label, scope: 'global', path: `/globals/${id}`, widget, default: value, help },
});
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
  gizmos: {},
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
      subcategories: [{ id: 'floors', label: 'Floors & walls', kind: 'assets', items: items('Floor', 'Wall') }],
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
    control('volume.music', 'Music', slider(0, 100, '%'), 80),
  ],
};

/** A game that says it is ready and shows the boards' picture of it: the editor over it is the design. */
const FRAME = `<!doctype html><meta charset="utf-8"><title>Game</title>
<style>html{overflow:hidden}img{position:fixed;top:0;object-fit:cover}</style>
<script>
  const app = new URL(document.referrer).origin;
  let port, id = 0;
  // Where V2CellarArenaDesktop has its Goblin Brute.
  const isDesktop = screen.width === 1440;
  const brute = Object.assign(new Image(), { hidden: true, src: '/frame-bootstrap${BOARDS}/ev2/goblin-brute.png' });
  brute.style = 'left:330px;top:360px;width:150px;height:150px;object-fit:contain';
  const envelope = (t, payload, replyTo) => JSON.stringify({ v: 1, id: 'game-' + ++id, t, payload, replyTo });
  const send = (...message) => port.postMessage(envelope(...message));
  const answer = ({ t, id, payload }) => {
    if (t === 'design.apply') send('design.applied', { rev: payload.rev, result: 'live' }, id);
    if (t === 'editor.project') send('editor.projected', { position: [payload.x, 0, payload.y] }, id);
    if (t === 'editor.track') send('editor.screen', { things: payload.ids.map((id) => ({ id, ...(isDesktop ? { x: 405 / 1440, y: 485 / 900 } : { offscreen: true }) })) });
    if (t === 'editor.arena') brute.hidden = !isDesktop || !payload.layout?.length;
    if (t === 'save.capture') send('save.captured', { save: { saveSchemaVersion: 1, data: {} } }, id);
    if (t === 'editor.arena' && /^(reset|close)$/.test(payload.phase))
      send('editor.arenaApplied', { phase: payload.phase, operationId: payload.operationId }, id);
  };
  addEventListener('message', ({ data, ports }) => {
    if (port || !ports[0] || typeof data !== 'string') return;
    port = ports[0];
    port.onmessage = (event) => typeof event.data === 'string' && answer(JSON.parse(event.data));
    const manifest = ${JSON.stringify(manifest)};
    send('ready', { protocol: 1, manifest, marks: [], screenTracking: true }, JSON.parse(data).id);
    send('load.frame', {});
  });
  const hello = () => port || (parent.postMessage(envelope('hello', { protocol: 1 }), app), setTimeout(hello, 100));
  addEventListener('DOMContentLoaded', () => {
    // Where each board has it: under all of the screen, also under the message bar.
    const [name, left, width] = { 390: ['scene-390x844', 0, 390], 844: ['scene-844x390', -200, 1044] }[screen.width] ?? ['ev2/gc-desktop', 0, 1440];
    const picture = Object.assign(new Image(), { src: '/frame-bootstrap${BOARDS}/' + name + '.jpg' });
    document.body.append(Object.assign(picture, { style: \`left:\${left}px;width:\${width}px;height:\${screen.height}px\` }), brute);
    hello();
  });
</script>`;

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
const asset = (id: string, title: string, kind: string, previews: object) => ({
  ...{ id, title, kind, previews, pack: { id: 'pack', title: 'Example pack' }, license: 'CC0' },
  ...{ rights: { uses: ['in-game'], attribution: null }, aiGenerated: false, usedIn: [] },
});
const media = `/api/v1/artifacts/media/d/cellar/${BUILD}/media/editor`;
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
/** The boards' menu says that something in another game waits for an answer. */
const id = 'dec_0000000000000001';
export const waiting = {
  identity: {
    ...{ source: 'game', daemon: 'game', repo: 'example/game', ticket: '42', command_id: id },
    game_id: 'g_00000000-0000-4000-8000-000000000002',
  },
  command: {
    ...{ job_id: null, ticket: '42', title: 'Question', command_id: id, decision_id: id, version: 1 },
    ...{ question: 'Which one?', blocking: false, opened_at: '2026-11-20T12:00:00.000Z' },
    options: items('A', 'B'),
  },
  game_title: 'Another game',
};
const own = '/api/v1/games/cellar';
const files = `/api/v1/artifacts/bytes/cellar/${BUILD}`;
const left = (id: string, usedPercent: number) => ({
  ...{ id, label: id, usedPercent, resetsAt: null, basis: 'measured', observedAt: null, stale: false },
});
/** The editor over a running game. */
export const editor = (arrive: AppFixture['arrive']): AppFixture => ({
  head: '.ogm-board.ev',
  frame: FRAME,
  post: {
    '/api/v1/voice/token': { token: 't', url: 'wss://voice.invalid', expires_at: '2099-01-01T00:00:00.000Z' },
    '/api/catalog/browser': ({ allowed }: { allowed?: { ids: string[] } }) => ({
      ...{ trail: [], categories: [], packs: {}, nextCursor: null, editorFilterApplied: true },
      assets: catalogue.filter(({ id }) => !allowed || allowed.ids.includes(id)),
    }),
    '/api/v1/artifacts/access': { allowed: true },
    '/api/v1/artifacts/frame-bindings': { binding: `fixture.${'a'.repeat(43)}`, renewInMs: 3_600_000 },
    [`${own}/branches/main/lease`]: { token: 1, expiresAt: '2099-01-01T00:00:00.000Z' },
    [`${own}/branches/main/lease/heartbeat`]: { token: 1, expiresAt: '2099-01-01T00:00:00.000Z' },
  },
  get: {
    '/api/v1/me/review-games': { games: [] },
    ...Object.fromEntries(catalogue.map((entry) => [`/api/catalog/assets/${encodeURIComponent(entry.id)}`, entry])),
    '/api/v1/jobs': { jobs: [] },
    '/api/v1/me/tasks': { tasks: [waiting], incomplete: false },
    '/api/v1/energy': {
      ...{ level: 'healthy', preference: 'balanced', windows: [], services: [] },
      sources: [left('claude:max', 38), left('fal', 60)],
    },
    [own]: { id: 'cellar', ownerId: 'u1', title: 'Goblin Cellar', canEdit: true, visibility: 'private' },
    [`${own}/branches`]: { branches: [] },
    [`${own}/published`]: { buildId: BUILD, releaseId: 'r1', version: '1.0.0' },
    [`${own}/assets/allowlist`]: { assets: catalogue.map(({ id }) => ({ id })) },
    [`${own}/assets/scope`]: { resolved: { packs: ['pack'], only: [], excluded: [] } },
    [`${own}/scene-access`]: { grant: 'g' },
    [`${own}/editor/saved/preset`]: { saved: [] },
    [`${own}/editor/saved/fight`]: {
      saved: [{ id: 'f1', label: 'Fight 1', body: [], createdBy: 'u1', updatedAt: '2026-11-20T12:00:00.000Z' }],
    },
    [`${media}/arena.jpg`]: new BoardPicture(`${BOARDS}/ev2/cat-gc-arena.jpg`),
    [`${media}/map.jpg`]: new BoardPicture(`${BOARDS}/ev2/cat-gc-map.jpg`),
    ...Object.fromEntries(
      ['scout', 'brute', 'chief'].map((name) => [
        `/api/catalog/media/goblin-${name}`,
        new BoardPicture(`${BOARDS}/ev2/goblin-${name}.png`),
      ]),
    ),
    [`${own}/workers`]: { workers: [] },
    [`${own}/editor/fallback`]: { mode: 'request', palette: { categories: [], items: [] } },
    [`${own}/editor/scenes`]: { scenes: [] },
    [`${own}/editor/library`]: { groups: [], packs: [], items: [] },
    [`${own}/builds/${BUILD}/design`]: { rev: 4, buildId: BUILD, doc },
    [`${own}/branches/main/design`]: { rev: 4, buildId: BUILD, doc },
    [`${own}/branches/main/editor/baseline`]: {
      ...{ rev: 4, buildId: BUILD, doc: released, released: true, live: null },
      overrides: ['combat.damage@global', 'combat.hitstop@global'],
    },
    [`${files}/manifest.json`]: manifest,
  },
  streams: { [`${own}/branches/main/transactions`]: [] },
  async arrive(page) {
    await page.locator('.ogm-board.ev').getByRole('navigation', { name: 'Categories' }).waitFor(timeout);
    await arrive(page);
    await rest(page);
  },
});

export async function placeBrute(page: Page, x: number, y: number) {
  await page.locator('.ev .tiles').getByRole('button', { name: 'Goblin Brute', exact: true }).click(timeout);
  const canvas = page.getByRole('application', { name: 'Place Goblin Brute' });
  await canvas.click({ position: { x, y }, ...timeout });
  await canvas.waitFor({ state: 'detached', ...timeout });
}

/** The editor over a running game: its first category, another one, its settings, and everything folded away. */
export const ARENA_FIXTURES: Record<string, AppFixture> = {
  'editor-arena': editor(async (page) => {
    if (page.viewportSize()?.width !== 1440) return;
    /* A placed thing is the selected one, as the board's is. */
    await placeBrute(page, 405, 485);
    await page.locator('.hdl.msg').waitFor(timeout);
  }),
  'editor-sound': editor(async (page) => {
    await page.getByRole('button', { name: 'Sound', exact: true }).click(timeout);
    /* The boards' first track is the picked one, and paused. There is no sound here, so the player only says so. */
    await page.evaluate(() => {
      const say = (type: 'play' | 'pause') =>
        function (this: HTMLMediaElement) {
          Object.defineProperty(this, 'paused', { value: type === 'pause', configurable: true });
          this.dispatchEvent(new Event(type));
          return Promise.resolve();
        };
      Object.assign(HTMLMediaElement.prototype, { play: say('play'), pause: say('pause') });
    });
    for (const press of ['Play', 'Pause'])
      await page.getByRole('button', { name: `${press} Dark Whispers` }).click(timeout);
    await page.getByRole('button', { name: 'Play Dark Whispers' }).waitFor(timeout);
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
