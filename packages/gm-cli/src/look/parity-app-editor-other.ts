import { readFileSync } from 'node:fs';

import { showTrack } from './parity-app-editor-arena.js';
import {
  asset,
  BOARDS,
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
import { BoardPicture, type AppFixture } from './parity-app-logo.js';

type Page = Parameters<AppFixture['arrive']>[0];

const read = (path: string) => readFileSync(new URL(`../../../../${path}`, import.meta.url), 'utf8');
const all = (text: string, pattern: RegExp) => [...text.matchAll(pattern)].map(([, ...found]) => found as string[]);
const first = (text: string, pattern: RegExp) => pattern.exec(text)?.slice(1) ?? [];

function sourceOf(screen: string) {
  const { screens } = JSON.parse(read('apps/web/design-parity/screens.json')) as {
    screens: Record<string, { source: string }>;
  };
  return screens[screen]!.source;
}

/**
 * What a board shows of its game, read from the board itself: every size has a board of its own, with its own picture
 * and cards.
 */
function boardOf(screen: string) {
  const html = read(sourceOf(screen));
  const [title = ''] = first(html, /<title>(.*?) · /u);
  const [fit, src = '', style] = first(html, /<img class="bg ?(fit)?" src="([^"]*)" alt="" style="([^"]*)"/u);
  const sections = all(html, /(<section class="mgrp.*?<\/section>)/gsu).map(([section = '']) => ({
    label: first(section, /class="h3">([^<]*)/u)[0]!,
    note: first(section, /class="sub">([^<]*)/u)[0]!,
    tracks: all(section, /_blob\/(\w+)".*?ab-tname">([^<]*).*?class="base" d="([^"]*)".*?<span>(\d+):(\d+)/gsu).map(
      ([picture, name, wave, minutes, seconds]) => ({
        ...asset(pick(idOf(name!)), name!, 'music', {
          thumb: `/api/catalog/blobs/${picture}${picture}`,
          clip: `/api/catalog/media/${idOf(name!)}`,
        }),
        durationSeconds: Number(minutes) * 60 + Number(seconds),
        waveform: {
          url: `/api/catalog/media/${idOf(name!)}`,
          /* The loudest bar is 40 high. */
          peaks: all(wave!, /M[\d.]+ ([\d.]+)V([\d.]+)/gu).map(([top, bottom]) => (Number(bottom) - Number(top)) / 40),
        },
      }),
    ),
  }));
  const cards = all(html, /<span class="im"><img src="\/_blob\/(\w+)"[^>]*><\/span><span class="nm">([^<]*)/gu);
  const [tile] = first(html, /<nav class="catnav.*?<img src="([^"]*)"/su);
  return { title, picture: { fit, src, style }, sections, cards, tile };
}
type Board = ReturnType<typeof boardOf>;
const idOf = (name: string) => name.toLowerCase().replaceAll(' ', '-');

const chips = (...labels: string[]) =>
  items(...labels).map((chip) => ({ ...chip, kind: 'assets', items: [{ id: `${chip.id}-1`, label: chip.label }] }));
const arena = { id: 'arena', label: 'Arena', icon: 'swords-crossed' };
const map = { id: 'map', label: 'Map', icon: 'map-folded' };
const sound = { id: 'sound', label: 'Sound', icon: 'music-note' };
const music = { kind: 'asset', assetKind: 'music' };
const hush = {
  ...sound,
  subcategories: [{ id: 'music', label: 'Music', kind: 'controls', controls: ['volume.music'] }],
};

/** Music and Effects, with a card for each of the board's places that play something. */
const soundOf = ({ sections }: Board) => ({
  ...sound,
  subcategories: [
    { id: 'music', label: 'Music', kind: 'controls', controls: sections.map(({ label }) => `music.${idOf(label)}`) },
    { id: 'effects', label: 'Effects', kind: 'controls', controls: ['sfx.hit'] },
  ],
  settings: { controls: ['volume.music'] },
});
const slots = ({ sections }: Board) => [
  ...sections.map(({ label, note, tracks }) => {
    const ids = tracks.map(({ id }) => ({ id }));
    /* The app says "One track" itself. */
    return note === 'One track'
      ? control(`music.${idOf(label)}`, label, music, ids[0])
      : control(`music.${idOf(label)}`, label, { ...music, list: true }, ids, note);
  }),
  control('sfx.hit', 'Hit', { kind: 'asset', assetKind: 'sfx' }, { id: pick('hit') }),
];

/** One card is picked, and Test plays it with its stats. */
const fights = {
  ...arena,
  subcategories: [
    {
      ...{ id: 'enemies', label: 'Enemies', icon: 'monster', kind: 'test' },
      items: items('Slime', 'Goblin', 'Mage'),
      fields: [
        { id: 'health', label: 'Health', ...slider(0, 30), default: 12 },
        { id: 'damage', label: 'Damage', ...slider(0.5, 5.5, undefined, 0.5), default: 2 },
        { id: 'speed', label: 'Speed', ...slider(0, 2, '×', 0.1), default: 1 },
        { id: 'count', label: 'How many', ...slider(1, 11), default: 3 },
      ],
    },
    { id: 'bosses', label: 'Bosses', icon: 'monster', kind: 'test', items: items('Giant') },
  ],
};
const tuning = {
  ...{ id: 'tuning', label: 'Tuning', icon: 'sliders' },
  subcategories: [
    {
      ...{ id: 'run', label: 'Run', kind: 'controls', controls: ['run.difficulty', 'run.floor', 'run.bosses'] },
      actions: [
        { id: 'save.clear', label: 'Clear save' },
        { id: 'run.start', label: 'New run' },
      ],
    },
    { id: 'cheats', label: 'Cheats', kind: 'controls', controls: ['volume.music'] },
  ],
};
const tuned = [
  control('run.difficulty', 'Difficulty', { kind: 'choice', options: options('Easy', 'Normal', 'Hard') }, 'normal'),
  control('run.floor', 'Start floor', slider(1, 10), 1),
  control('run.bosses', 'Bosses only', { kind: 'toggle' }, false),
];

/** What House of Loki shows on a touchscreen, so its first category has the gear for the default controls (#3402). */
const onScreen = { move: 'stick', attack: 'button' };

type Declared = {
  categories: (board: Board) => object[];
  controls?: (board: Board) => object[];
  shape?: object;
  actions?: object;
};

function gameOf(screen: string, { categories, controls = () => [], shape, actions = {} }: Declared): BoardGame {
  const board = boardOf(screen);
  const { title, picture, sections, cards, tile } = board;
  const id = 'other';
  const css = `left:0;top:0;width:100%;height:100%;${picture.fit ? 'object-fit:contain;background:#000' : `object-fit:cover;${picture.style}`}`;
  const shown = { file: picture.src.replace(/^assets\//u, ''), css };
  const manifest = {
    ...{ id, sdk: '^1.0.0', title, inputs: { actions }, view: 'topdown', dimension: '2d', capabilities: [] },
    presentation: { orientation: 'any', ...(shape ?? { minLogical: { w: 100, h: 60 }, fit: 'responsive' }) },
    ...{ palette: { categories: [], items: [] }, tools: ['select', 'place'], gizmos: {} },
    ...{ grid: { size: 1, units: 'tile' }, saves: false, overrides: { aliases: {}, retired: [] } },
    editorCategories: categories(board),
    controls: [...controls(board), control('volume.music', 'Volume', slider(0, 100, '%'), 80)],
  };
  return {
    ...{ id, manifest, pictures: { 390: shown, 844: shown, 1440: shown } },
    assets: [
      ...sections.flatMap(({ tracks }) => tracks),
      ...cards.map(([picture, name]) => {
        return asset(pick(idOf(name!)), name!, 'sprite', { thumb: `/api/catalog/blobs/${picture}${picture}` });
      }),
    ],
    get: tile ? { [`${MEDIA}/tile.png`]: new BoardPicture(tile.replace(/^assets/u, BOARDS)) } : {},
  };
}
const MEDIA = '/api/v1/artifacts/media/d/other/b_01BX5ZZKBKACTAV9WEVGEMMVRZ/media/editor';

/** The boards are only read when one of them is captured. */
const later = (fixture: () => AppFixture): AppFixture => ({
  head: '.ogm-board.ev',
  get post() {
    return fixture().post;
  },
  get get() {
    return fixture().get;
  },
  get frame() {
    return fixture().frame;
  },
  get streams() {
    return fixture().streams;
  },
  arrive: (page) => fixture().arrive(page),
});

/** One fixture for each size of a board. */
function sizes(name: string, declared: Declared, arrive: (page: Page, board: Board) => Promise<void>) {
  return ['', '-landscape', '-desktop'].map((size): [string, AppFixture] => {
    const screen = `${name}${size}`;
    let made: AppFixture | undefined;
    const fixture = () =>
      (made ??= gameEditor(gameOf(screen, declared), async (page) => {
        await arrive(page, boardOf(screen));
        /* Text that moved by half a pixel keeps its old place until it is drawn anew. */
        await page
          .locator('.ev')
          .getByRole('region', { name: 'Catalogue' })
          .evaluate((panel: HTMLElement) => {
            panel.style.display = 'none';
            panel.getBoundingClientRect();
            panel.style.display = '';
          });
        await rest(page);
      }));
    return [screen, later(fixture)];
  });
}
const openSound = async (page: Page, { sections }: Board) => {
  await page.getByRole('button', { name: 'Sound', exact: true }).click(timeout);
  await showTrack(page, sections[0]!.tracks[0]!.title);
};

/** The rest of the catalogue over the editor: its first page, with what the board's sample data counts. */
let sheet: AppFixture | undefined;
const more = () => (sheet ??= sheetOf('editor-more'));
function sheetOf(screen: string) {
  const html = read(sourceOf(screen));
  const [picture, name, css] = first(html, /<img src="([^"]*)" alt="(.*?) map" style="([^"]*)"/u);
  /* The picture ends where the sheet begins; under it is the page's night. */
  const shown = { file: picture!, css: `${css};box-shadow:0 0 0 100vh #0f0e16` };
  const game = gameOf('editor-arena-tiles', {
    categories: () => [
      {
        ...{ ...arena, canvas: 'arena' },
        subcategories: [{ ...chips('Monsters')[0], catalogue: { path: ['visual'] } }],
      },
      hush,
    ],
  });
  const folder = (label: string, count: number, packs: number) => ({
    ...{ id: idOf(label), label, count, packs, samples: [] },
  });
  const fixture = gameEditor(
    { ...game, manifest: { ...game.manifest, title: name! }, pictures: { 390: shown } },
    async (page) => {
      await page.getByRole('button', { name: 'Catalogue', exact: true }).click(timeout);
      const browser = page.locator('.editor-asset-browser');
      await browser.getByRole('button', { name: 'Assets', exact: true }).click(timeout);
      await browser.getByRole('button', { name: 'Allowed', exact: true }).click(timeout);
      await browser.getByText('Audio').first().waitFor(timeout);
      await rest(page);
    },
  );
  const categories = [folder('Visual', 9, 5), folder('Audio', 5, 2)];
  const own = '/api/v1/games/other';
  const [logo] = first(read('docs/design/ux-canvas/project/AssetBrowser.dc.html'), /"game":\{[^}]*"img":"([^"]*)"/u);
  return {
    ...fixture,
    get: {
      ...fixture.get,
      [own]: { ...(fixture.get![own] as object), coverUrl: logo },
      [`${own}/assets/taxonomy`]: { version: 1, scope: 'allowed', nodes: [] },
      '/api/catalog/packs': { packs: [] },
    },
    post: {
      ...fixture.post,
      '/api/catalog/browser': ({ path }: { path: string[] }) => ({
        trail: path.map((id) => ({ id, label: 'Visual' })),
        ...{ categories: path.length ? [] : categories, packs: {}, assets: [], nextCursor: null },
      }),
    },
  };
}

/** The editors that the boards draw for other games: their sounds, their cards, a fight to test, and their tuning. */
export const OTHER_FIXTURES: Record<string, AppFixture> = Object.fromEntries([
  ...sizes(
    'editor-sound-lists',
    {
      /* The board has the tools, so something in this game can be placed. */
      categories: (board) => [
        { id: 'rules', label: 'Rules', icon: 'dice', canvas: 'arena', subcategories: chips('Pieces') },
        soundOf(board),
      ],
      controls: slots,
    },
    openSound,
  ),
  ...sizes(
    'editor-sound-framed',
    {
      categories: (board) => [
        { ...arena, canvas: 'arena', subcategories: chips('Monsters') },
        { ...map, canvas: 'arena', subcategories: chips('Towns') },
        soundOf(board),
      ],
      controls: slots,
      shape: { minLogical: { w: 920, h: 518 }, fit: 'fixed' },
    },
    openSound,
  ),
  ...sizes(
    'editor-arena-tiles',
    {
      categories: ({ cards }) => [
        {
          ...{
            ...arena,
            screenshot: 'media/editor/tile.png',
            canvas: 'arena',
            settings: { controls: ['volume.music'] },
          },
          subcategories: [
            {
              ...{ id: 'monsters', label: 'Monsters', icon: 'monster', kind: 'assets' },
              items: cards.map(([, label]) => ({ id: idOf(label!), label, asset: pick(idOf(label!)) })),
              catalogue: { path: ['visual'] },
            },
            ...chips('Heroes', 'Items', 'Environment'),
          ],
        },
        { ...map, canvas: 'arena', subcategories: chips('Camps') },
        { id: 'visuals', label: 'Visuals', icon: 'sun', canvas: 'arena', subcategories: chips('Light') },
        { id: 'run', label: 'Run', icon: 'route', canvas: 'arena', subcategories: chips('Start') },
        hush,
      ],
    },
    async () => {},
  ),
  ...sizes(
    'editor-arena-test',
    {
      categories: () => [fights, tuning, hush],
      controls: () => tuned,
      shape: { minLogical: { w: 992, h: 661 }, fit: 'fixed' },
      actions: onScreen,
    },
    async () => {},
  ),
  ...sizes(
    'editor-tuning',
    {
      categories: () => [fights, tuning, hush],
      controls: () => tuned,
      shape: { minLogical: { w: 992, h: 558 }, fit: 'fixed' },
      actions: onScreen,
    },
    async (page) => {
      await page.getByRole('button', { name: 'Tuning', exact: true }).click(timeout);
      await page.getByRole('switch', { name: 'Bosses only' }).waitFor(timeout);
    },
  ),
  ['editor-more', later(more)],
]);
