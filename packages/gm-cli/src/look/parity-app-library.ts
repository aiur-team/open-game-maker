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
  packs: Object.fromEntries((assets as typeof monsters).map(({ pack }) => [pack.id, 1])),
  assets,
  nextCursor: null,
});
const way = [
  ['visual', 'Visual'],
  ['pixel', 'Pixel art'],
  ['ssi', 'SSI'],
  ['monsters', 'Monsters'],
] as const;
const steps = way.map(([id, label]) => ({ id, label }));
const approved = ({ path }: { path: string[] }) => {
  const next = way[path.length];
  return level(
    steps.slice(0, path.length),
    next ? [category(next[0], next[1], monsters.length, 2)] : [],
    next ? [] : monsters,
  );
};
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
  'allowed-assets': {
    head: '.allowlist-screen h1',
    post: { '/api/catalog/browser': approved },
    get: {
      ...catalogue,
      ...allowing,
      '/api/catalog/packs': { packs: monsters.map(({ pack }) => pack) },
    },
    async arrive(page) {
      for (const [, label] of way)
        await page
          .locator('.allowlist-screen')
          .getByRole('button', { name: new RegExp(`^${label}`, 'iu') })
          .last()
          .click(timeout);
      await showing('Warrior')(page);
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
