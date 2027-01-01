import type { AppFixture } from './parity-app-logo.js';

type Page = Parameters<AppFixture['arrive']>[0];
const timeout = { timeout: 10_000 };
const time = '2026-11-20T12:00:00.000Z';

async function rest(page: Page) {
  await page.mouse.move(0, 0);
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
}
const showing = (text: string) => async (page: Page) => {
  await page.getByText(text, { exact: true }).first().waitFor(timeout);
  await rest(page);
};
/** A board's picture, at an address the catalogue takes. */
const art = (hash: string) => `/api/catalog/blobs/${hash}${hash}`;

const game = (id: string, title: string, cover: string) => ({
  id,
  slug: id,
  title,
  ownerId: 'u1',
  canPlay: true,
  canEdit: true,
  coverUrl: `/_blob/${cover}`,
  repo: null,
  createdAt: time,
  visibility: 'listed',
});
/** What the editor behind a game's page asks for. */
const edited = (id: string, title: string, cover: string) => {
  const own = game(id, title, cover);
  return {
    '/api/v1/games': { games: [own] },
    [`/api/v1/games/${id}`]: own,
    [`/api/v1/games/${id}/branches`]: { branches: [] },
    [`/api/v1/games/${id}/published`]: { buildId: 'b1', releaseId: 'r1', version: '1.0.0' },
    [`/api/v1/games/${id}/branches/main/design`]: {
      rev: 1,
      buildId: 'b1',
      doc: { schemaVersion: 1, globals: {}, entities: {} },
    },
    [`/api/v1/games/${id}/workers`]: { workers: [] },
    [`/api/v1/games/${id}/review-rounds`]: { rounds: [] },
    [`/api/v1/games/${id}/previews`]: { previews: [] },
    [`/api/v1/games/${id}/tickets/completed`]: { tickets: [] },
  };
};
const base = {
  '/api/v1/me': { user: { id: 'u1', email: 'kim@example.com' }, platformRole: 'admin', capability: 'creator' },
  '/api/v1/me/review-games': { games: [] },
  '/api/v1/jobs': { jobs: [] },
};

/** Resources.dc.html: 62% of the week's Minerals and 40% of the month's Gas are left. */
const reading = (id: string, label: string, usedPercent: number, resetsAt: string) => ({
  id,
  label,
  usedPercent,
  resetsAt,
  basis: 'reported',
  observedAt: '2026-12-01T12:00:00Z',
  stale: false,
});
const energy = {
  level: 'healthy',
  preference: 'balanced',
  windows: [],
  services: [],
  sources: [
    reading('codex:weekly', 'Codex weekly', 38, '2026-12-17T09:00:00Z'),
    reading('fal', 'fal monthly', 60, '2027-01-01T00:00:00Z'),
  ],
};
/* A share is of what is used, and the screen shows it as a part of the whole: 17.7% is 46.6% of the used 38%. */
const share = (minerals: number, gas: number) => ({
  mineralsPercent: (minerals / 38) * 100,
  gasPercent: gas || null,
});
const task = (title: string, detail: string, minerals: number, gas: number, picture?: string) => ({
  id: title,
  title,
  detail,
  imageUrl: picture ? `/_blob/${picture}` : null,
  stopped: false,
  ...share(minerals, gas),
});
const shipped = (count: number) => Array.from({ length: count }, (_, index) => task(`Task ${index}`, 'Shipped', 1, 1));
const played = (id: string, title: string, picture: string, amounts: object, active: object[], previous: number) => ({
  id,
  title,
  imageUrl: `/_blob/${picture}`,
  ...amounts,
  active,
  previous: shipped(previous),
});
const cellar = played(
  'cellar',
  'Goblin Cellar',
  '33655e496ef4fd332a1df4deee09c1b8',
  share(17.7, 22),
  [
    task('Torch light flicker', 'Codex agent · working 14 min', 3.1, 0, '3c8d080041286ff7d17128cc9c129b49'),
    task('Cellar door sound', 'Claude agent · working 6 min', 1.2, 0.8),
    task('Rat swarm enemy sprite', 'Codex agent · working 41 min', 2.4, 6, '29faedcfac6f850f5735f96a871e27af'),
  ],
  4,
);
const working = (count: number) => shipped(count);
const games = [
  cellar,
  played('blobs', 'Blobs VS Blocks', '36f06e48366123d553b4a11e8f4a1e7d', share(9.4, 8.5), working(1), 2),
  played('restore', 'RestoreBound', '69e3afe35eab1b5605d85af54f18df5c', share(5.1, 5), working(1), 1),
  played('dusk', 'Dusk Helm', 'c06c61714c81b8dc8a6611767731baa6', share(4.2, 24.5), [], 2),
];
const spentOn: [string, number, number][] = [
  ['Goblin Cellar', 12.2, 16],
  ['Dusk Helm', 4.2, 24.5],
  ['Blobs VS Blocks', 6, 4],
  ['RestoreBound', 5.1, 2.5],
];
const spender = (id: string, name: string, amounts: object, counts: number[]) => ({
  id,
  name,
  ...amounts,
  games: counts.map((count, index) => ({
    id: `${id}${index}`,
    title: spentOn[index]![0],
    ...share(spentOn[index]![1], spentOn[index]![2]),
    active: [],
    previous: shipped(count),
  })),
});
const spenders = [
  spender('u1', 'Kit', share(27.5, 47), [6, 2, 3, 4]),
  spender('u2', 'Ada', share(6.5, 9), [1, 3]),
  spender('u3', 'QA', share(4, 4), [2]),
];
const ledger = { id: 'fal/ledger', left: 2, limit: 5 };
const resources = {
  ...base,
  '/api/v1/energy': energy,
  '/api/v1/energy/resources': { games },
  '/api/v1/energy/resources/admin': { players: spenders, assets: [] },
  '/api/v1/energy/admin': { ...energy, resources: [ledger] },
};
/** These two boards show a maker: only admins see dollars (#4035), as on ResourcesAdmin.dc.html. */
const makerResources = { ...resources, '/api/v1/me': { ...base['/api/v1/me'], platformRole: 'none' } };
/** ABCatalogue.dc.html and ABAllowlist.dc.html: the first level of all assets, and one game's approved monsters. */
const asset = (id: string, title: string, pack: string, picture: string) => ({
  id,
  title,
  kind: 'sprite',
  pack: { id: pack.toLowerCase().replaceAll(' ', '-'), title: pack },
  license: 'In-game',
  rights: { uses: ['in-game'], attribution: null },
  aiGenerated: false,
  usedIn: [],
  previews: { thumb: art(picture) },
});
const monsters = [
  asset('ssi-warrior', 'Warrior', '2D HD Undead Pack 1', 'd5643adb720286764f0cf965c93dcf50'),
  asset('ssi-enemy1', 'Enemy 1', 'Fantasy Tileset Isometric', '119c33ececd311531eabf0650a0cc0f8'),
];
const category = (id: string, label: string, count: number, packs: number) => ({
  id,
  label,
  count,
  packs,
  samples: [],
});
const level = (trail: object[], categories: object[], assets: object[] = []) => ({
  trail,
  categories,
  packs: (assets as typeof monsters).reduce<Record<string, number>>(
    (counts, { pack }) => ({ ...counts, [pack.id]: (counts[pack.id] ?? 0) + 1 }),
    {},
  ),
  assets,
  nextCursor: null,
});
const toThem = [
  ['visual', 'Visual'],
  ['pixel', 'Pixel art'],
  ['ssi', 'SSI'],
  ['monsters', 'Monsters'],
] as const;
type Way = readonly (readonly [id: string, label: string])[];
type Browse = { path: string[]; packs?: string[] };
const browsing =
  (all: typeof monsters, way: Way = toThem) =>
  ({ path, packs }: Browse) => {
    const steps = way.map(([id, label]) => ({ id, label }));
    const assets = all.filter(({ pack }) => !packs?.length || packs.includes(pack.id));
    const next = way[path.length];
    if (!next) return level(steps, [], assets);
    const beside = path.length === 3 ? ['Characters', 'Monsters', 'Environment', 'Items'] : [next[1]];
    const categories = beside.map((label) =>
      category(label === next[1] ? next[0] : label.toLowerCase(), label, assets.length, 2),
    );
    return level(steps.slice(0, path.length), categories);
  };
const approved = browsing(monsters);
/** The board of the sheet writes the packs' names out. */
const namedMonsters = monsters.map((one) => ({ ...one, pack: { ...one.pack, title: `SSI ${one.pack.title}` } }));
const catalogue = {
  ...base,
  '/api/catalog/taxonomy/thumbnails': { version: 1, thumbnails: {} },
  '/api/catalog/packs': { packs: [] },
};
const allowing = {
  ...edited('dusk', 'Dusk Helm', 'ea050f349c381e13fd18f91eef34fe1c'),
  '/api/v1/games/dusk/assets/allowlist': { assets: monsters.map(({ id }) => ({ id })) },
  '/api/v1/games/dusk/assets/taxonomy': { version: 1, scope: 'allowed', nodes: [] },
};

/** AssetScopeSheet.dc.html: each artist with the pictures of its packs, as whole models, pixels or covers. */
type Look = 'specimen' | 'sheet' | 'thumb';
const artists: [id: string, packs: number, look: Look, pictures: string[]][] = [
  ['kenney', 264, 'specimen', ['056aaed7ecce762762715d9cde576db7']],
  ['kenney', 264, 'sheet', ['5efdca6a4f71c7235f89eb6fa1acfc34']],
  ['kenney', 264, 'specimen', ['508785edc3be132961103aec12175f86', '105dd5d9bdcceea15c3382ef641e6171']],
  [
    'kaykit',
    25,
    'specimen',
    [
      '7bf7f1b74ce8842e594ea7e98e34007a',
      '848cc03906c7bf0bc6552def5bdccfa4',
      '3242c71b419da62c6972dc0b54b900fc',
      '07db931e4896880ebafcd7e04c7823ff',
    ],
  ],
  ['smallscaleint', 31, 'thumb', ['4397239b4a70c07cea6dc50c5900adb2']],
  [
    'smallscaleint',
    31,
    'sheet',
    ['d5643adb720286764f0cf965c93dcf50', '83296f40399346c5587b3705a5334e89', 'd0f826e4d89e90535a9cd4d849db1a1c'],
  ],
  ['quaternius', 8, 'thumb', ['0333ae1784bf9eda4605a2ddf38e5666', 'c7d33d7df3f724e59bd28c2f6d104ed6']],
  ['leartes', 33, 'thumb', ['454c91a250217c9a32bfc53dac08dbd2']],
  ['hivemind', 9, 'thumb', ['b4f20a7ca5c118862f33c497635a3ede']],
  ['chierit', 2, 'sheet', ['809544ab3918ea74706c715480763b72']],
  ['abstraction', 11, 'thumb', ['8421bc750aea9f6c1b0c1d3c83da2593']],
];
const chosen = { artists: ['kenney'], styles: ['kenney-lowpoly-3d'], packs: [], subpacks: [] };
const scope = {
  scope: { version: 1, include: chosen, exclude: { artists: [], styles: [], packs: [], subpacks: [] } },
  resolved: { packs: [], subpacks: [] },
  artists: [...new Map(artists.map(([id, packs]) => [id, { id, label: id, packs, assets: packs }])).values()],
  styles: [],
  packs: artists.flatMap(([artist, , look, pictures]) =>
    pictures.map((picture) => ({
      id: picture,
      title: artist,
      artist,
      styles: [],
      subpacks: [],
      assets: 1,
      previews: { [look]: art(picture) },
    })),
  ),
};
/** Off the last press, so nothing stands in its hover or focus look. */
const away = async (page: Page) => {
  await page.mouse.move(195, 700);
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
};
const toMonsters =
  (screen: string, way: Way = toThem, last = 'Warrior') =>
  async (page: Page) => {
    for (const [, label] of way)
      await page
        .locator(screen)
        .getByRole('button', { name: new RegExp(`^${label}`, 'iu') })
        .last()
        .click(timeout);
    await showing(last)(page);
  };
const allowed = {
  ...catalogue,
  ...allowing,
  '/api/catalog/packs': { packs: monsters.map(({ pack }) => pack) },
};

/** ABCatalogueStates.dc.html: a game's monsters, two of them in the game and one with a thumb down. */
const rated = [
  asset('ssi-warrior', 'Warrior', '2D HD Undead Pack 1', 'd5643adb720286764f0cf965c93dcf50'),
  asset('ssi-wizard', 'Wizard', '2D HD Undead Pack 1', '047b41b4be31852cb0c134f1f43c7359'),
  asset('ssi-berserker', 'Berserker', '2D HD Undead Pack 1', '0eece84f63547ff287568103fd3c67cf'),
  asset('ssi-enemy1', 'Enemy 1', 'Fantasy Tileset Isometric', '119c33ececd311531eabf0650a0cc0f8'),
];
const rating = {
  ...catalogue,
  ...allowing,
  '/api/catalog/packs': { packs: rated.map(({ pack }) => pack) },
  '/api/v1/games/dusk/assets/allowlist': {
    assets: [{ id: 'ssi-warrior' }, { id: 'ssi-enemy1' }],
    dislikes: [{ id: 'ssi-berserker', source: 'catalogue', at: '2026-12-20T10:00:00.000Z' }],
  },
};

/** ABCatalogueFilters.dc.html: the characters of one style, from four packs. */
const characters = [
  asset('ssi-knight-hd', 'Knight', 'SSI 2D HD Character Knight', '0f39ec62dbeca3a9f7e3dc1a6555ae49'),
  asset('ssi-player', 'Player', 'SSI Fantasy Tileset Isometric', '5e13d91aba568994ed4a0c4657ed2c51'),
  asset('ssi-knight2d', 'Knight', 'SSI 2D Character Knight', '62744318cc9e5f96146b4960a68e452a'),
  asset('ssi-spearman', 'Spearman', 'SSI 2D Character Pack 2', '2f990f2e76e5e08942d756e1a93294e8'),
  asset('ssi-shaman', 'Shaman', 'SSI 2D Character Pack 2', 'be6decd04f7619f238e27410fe00f9cd'),
];
const toCharacters: Way = [...toThem.slice(0, 2), ['smallscaleint', 'SSI'], ['characters', 'Characters']];
const ofPacks = { ...catalogue, '/api/catalog/packs': { packs: characters.map(({ pack }) => pack) } };
const filtering = (pack?: string): AppFixture => ({
  head: 'h1',
  post: { '/api/catalog/browser': browsing(characters, toCharacters) },
  get: ofPacks,
  async arrive(page) {
    await toMonsters('.catalogue-screen', toCharacters, 'Shaman')(page);
    await page.getByRole('button', { name: /^Filter/u }).click(timeout);
    if (pack) await page.getByRole('checkbox', { name: pack }).click(timeout);
    await away(page);
  },
});

/** The resources, the assets and an imported game's source. */
export const LIBRARY_FIXTURES: Record<string, AppFixture> = {
  'admin-resources': { head: 'h1', locale: 'en-GB', post: {}, get: resources, arrive: showing('QA') },
  'games-resources': { head: 'h1', locale: 'en-GB', post: {}, get: makerResources, arrive: showing('Goblin Cellar') },
  'game-resources': {
    head: '.rs-screen h1',
    locale: 'en-GB',
    post: {},
    get: { ...makerResources, ...edited('cellar', 'Goblin Cellar', '33655e496ef4fd332a1df4deee09c1b8') },
    arrive: showing('Torch light flicker'),
  },
  'catalogue-game': {
    head: 'h1',
    post: {
      '/api/catalog/browser': level([], [category('visual', 'Visual', 9, 5), category('audio', 'Audio', 5, 2)]),
    },
    get: { ...catalogue, ...allowing },
    arrive: showing('5 packs'),
  },
  catalogue: {
    head: 'h1',
    post: {
      '/api/catalog/browser': level(
        [],
        [
          category('visual', 'Visual', 56, 19),
          category('audio', 'Audio', 31, 11),
          category('animation', 'Animation', 3, 2),
        ],
      ),
    },
    get: catalogue,
    arrive: showing('19 packs'),
  },
  'catalogue-rate': {
    head: 'h1',
    post: { '/api/catalog/browser': browsing(rated) },
    get: rating,
    async arrive(page) {
      await page.getByRole('button', { name: 'All assets' }).click(timeout);
      await toMonsters('.catalogue-screen')(page);
      await page.getByRole('button', { name: /^Review Wizard/u }).click(timeout);
      const review = page.getByRole('dialog', { name: 'Wizard' });
      await review.getByRole('button', { name: /^Thumbs up/u }).click(timeout);
      await review.getByLabel('Note').fill('Best one so far');
      await away(page);
    },
  },
  'catalogue-several': {
    head: 'h1',
    post: { '/api/catalog/browser': browsing(rated) },
    get: rating,
    async arrive(page) {
      await page.getByRole('button', { name: 'All assets' }).click(timeout);
      await toMonsters('.catalogue-screen')(page);
      await page.getByRole('button', { name: 'Select several' }).click(timeout);
      for (const name of ['Warrior', 'Enemy 1'])
        await page.getByRole('checkbox', { name: new RegExp(name, 'u') }).click(timeout);
      await away(page);
    },
  },
  'catalogue-filter': filtering(),
  'catalogue-filter-chosen': filtering('2D Character Pack 2'),
  'catalogue-packs': {
    head: 'h1',
    post: { '/api/catalog/browser': browsing(characters, toCharacters) },
    get: {
      ...ofPacks,
      ...allowing,
      '/api/v1/games/dusk/assets/allowlist': { assets: [{ id: 'ssi-player' }, { id: 'ssi-knight2d' }] },
    },
    async arrive(page) {
      await page.getByRole('button', { name: 'All assets' }).click(timeout);
      await toMonsters('.catalogue-screen', toCharacters, 'Shaman')(page);
      await away(page);
    },
  },
  'allowed-assets': {
    head: '.allowlist-screen h1',
    post: { '/api/catalog/browser': approved },
    get: allowed,
    arrive: toMonsters('.allowlist-screen'),
  },
  /* The sheet opens at its address; behind it, the board's page is at the monsters. */
  'asset-scope': {
    head: '.scope-sheet .ogm-glass-segmented',
    post: { '/api/catalog/browser': browsing(namedMonsters) },
    get: {
      ...allowed,
      '/api/catalog/packs': { packs: namedMonsters.map(({ pack }) => pack) },
      '/api/v1/games/dusk/assets/scope': scope,
    },
    async arrive(page) {
      await page.getByRole('button', { name: /^Kenney/u }).waitFor(timeout);
      await page.keyboard.press('Escape');
      await toMonsters('.allowlist-screen')(page);
      await page.getByRole('button', { name: 'Asset scope' }).click(timeout);
      await showing('Kenney')(page);
    },
  },
  source: {
    head: 'h1',
    post: {},
    get: {
      ...base,
      '/api/v1/games/blobs/external-source': {
        imported: true,
        title: 'Blobs VS Blocks',
        fork: '[your repo]',
        upstream: '[upstream repo]',
        importedRevision: 'a'.repeat(40),
        verified: true,
      },
      '/api/v1/games/blobs/upstream-update': {
        status: 'available',
        currentRevision: 'v2.4',
        upstreamRevision: 'v2.5',
      },
    },
    arrive: showing('Integrate with an agent'),
  },
};
