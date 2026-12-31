import type { AppFixture } from './parity-app-logo.js';

type Page = Parameters<AppFixture['arrive']>[0];
const timeout = { timeout: 10_000 };
const id = 'versions';
const at = `/api/v1/games/${id}`;

/** Versions.dc.html and its steps: a preview, Main, the live 3.0.0, three older releases and the forest version. */
const release = (version: string, day: string, seq: number, items: string[]) => ({
  id: `r${seq}`,
  version,
  seq,
  buildId: `b${seq}`,
  gameId: id,
  snapshotId: `s${seq}`,
  gitTag: `v${version}`,
  kind: 'publish',
  publishedBy: 'u1',
  publishedAt: `2026-${day}T12:00:00Z`,
  changelog: { summary: items[0], items: items.map((text) => ({ kind: 'add', text })) },
});
const first = release('2.0.0', '11-30', 1, ['First forest']);
const releases = [
  release('2.2.0', '12-08', 2, ['Added forest levels', 'Improved torch lighting']),
  release('2.2.1', '12-11', 3, ['Fixed the forest gate']),
  release('3.0.0', '12-14', 4, ['Added the boss arena']),
];
const design = { schemaVersion: 1, globals: {}, entities: {} };
const difference = (number: number, name: string, ours: string, theirs: string, resolution?: string) => {
  const path = `/globals/${name}`;
  const change = (after: string) => ({ path, before: 'Hall', after, txId: `t${number}` });
  return { id: `c${number}`, path, kind: 'both_changed', ours: change(ours), theirs: change(theirs), resolution };
};
const data = {
  [`${at}/branches`]: {
    branches: [
      { id: 'main', name: 'main', status: 'active', version: '3.0.0', latestBuildId: 'b4' },
      {
        id: 'forest',
        name: 'forest',
        status: 'active',
        version: '3.0.1',
        latestBuildId: null,
        createdAt: '2026-12-16T12:00:00Z',
      },
    ],
  },
  [`${at}/branches/main/design`]: { rev: 1, buildId: 'b4', doc: design },
  [`${at}/branches/forest/design`]: { rev: 1, buildId: 'b5', doc: design },
  [`${at}/published`]: { buildId: 'b4', releaseId: 'r4', version: '3.0.0' },
  [`${at}/publish-checks`]: { records: [] },
  [`${at}/clashing-offers`]: { offers: [] },
  [`${at}/builds`]: { builds: [{ id: 'b4', branchId: 'main', status: 'tested', artifact: 'present' }] },
  [`${at}/releases`]: { releases },
  [`${at}/publish-preview`]: {
    version: '3.1.0',
    rev: 1,
    liveReleaseId: 'r4',
    changelog: { summary: 'Added the waterfall door\nLanterns flicker near water', items: [] },
  },
  [`${at}/rollback-preview`]: { affectedSaves: 2 },
  [`${at}/branches/main/merges/m1`]: {
    id: 'm1',
    gameId: id,
    sourceBranchId: 'forest',
    targetBranchId: 'main',
    baseRev: 1,
    auto: [],
    conflicts: [
      difference(1, 'firstArena', 'Gate', 'Clearing', 'ours'),
      difference(2, 'lanterns', 'Blue', 'Amber'),
      difference(3, 'waterfall', 'Door', 'Cliff'),
    ],
    code: 'clean',
    status: 'resolving',
  },
};

/** The game that each side of the merge shows: the board's two pictures. */
const sides = `<!doctype html><title>Game</title><style>body{margin:0}img{display:block;width:100vw;height:100vh;object-fit:cover}</style>
<script>
const scene = location.href.includes('b5') ? 'torch' : 'crypt';
document.write('<img src="/frame-bootstrap/docs/design/ux-canvas/project/assets/ev2/scene-' + scene + '.jpg">');
</script>`;

async function rest(page: Page) {
  // On a low screen a click scrolls the window; the boards show its top.
  await page.locator('.mf-versions-window').evaluate((panel) => {
    for (const box of [panel, ...panel.querySelectorAll('*')]) box.scrollTop = 0;
  });
  await page.mouse.move(0, 0);
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
}
const row = (page: Page, name: string) =>
  page.locator('.mf-version', { hasText: name }).locator('button[aria-expanded]').first();

export function versionsFixtures(game: Record<string, unknown>): Record<string, AppFixture> {
  const fixture = (arrive: (page: Page) => Promise<void>, more: Partial<AppFixture> = {}): AppFixture => ({
    head: '.mf-versions-window',
    post: {},
    get: { ...game, ...data },
    async arrive(page) {
      await arrive(page);
      await rest(page);
    },
    ...more,
  });
  return {
    versions: fixture((page) => row(page, 'v3.0.0').click(timeout), {
      get: {
        ...game,
        ...data,
        [`${at}/releases`]: { releases: [first, ...releases] },
        [`${at}/previews`]: {
          previews: [{ ticket: '12', buildId: 'preview-1', createdAt: '2026-12-17T12:00:00Z', title: 'v3.1.0' }],
        },
      },
    }),
    'versions-release': fixture(async (page) => {
      await row(page, 'Other versions').click(timeout);
      await page.getByRole('button', { name: 'Merge forest' }).waitFor(timeout);
    }),
    'versions-old': fixture((page) => page.getByText('Fixed the forest gate').waitFor(timeout)),
    'versions-publish': fixture((page) =>
      page.getByRole('heading', { name: 'Publish v3.1.0', includeHidden: true }).waitFor(timeout),
    ),
    'versions-rollback': fixture(async (page) => {
      await page.getByText('2 saves stop loading until you publish again.').waitFor(timeout);
      await page.locator('.mf-version-acts button:enabled', { hasText: 'Roll back' }).waitFor(timeout);
    }),
    'versions-merge': fixture(
      async (page) => {
        for (const side of [0, 1])
          await page.frameLocator('.merge-frame iframe').nth(side).locator('img').waitFor(timeout);
        await page.waitForLoadState('networkidle', timeout);
      },
      { frame: sides },
    ),
  };
}
