import type { AppFixture } from './parity-app-logo.js';

type Page = Parameters<AppFixture['arrive']>[0];
const timeout = { timeout: 10_000 };
const art = (hash: string) => `/api/catalog/blobs/${hash}${hash}`;
const asset = (id: string, title: string, kind: string, pack: string, picture: string, more = {}) => ({
  ...{ id, title, kind, license: 'In-game', aiGenerated: false, usedIn: [] },
  pack: { id: pack.toLowerCase().replaceAll(' ', '-'), title: pack },
  rights: { uses: ['in-game'], attribution: null },
  previews: { thumb: art(picture) },
  ...more,
});
type Asset = ReturnType<typeof asset>;

/** ABNewGame.dc.html: the packs of the chosen look. */
const pack = (label: string, count: number, packs: number, picture: string) => ({
  ...{ id: label.toLowerCase().replaceAll(' ', '-'), label, count, packs },
  samples: [asset(label, label, 'sprite', label, picture)],
});
const PACKS = [
  pack('SSI (SmallScaleInt)', 21, 6, 'd5643adb720286764f0cf965c93dcf50'),
  pack('Kenney Tiny Dungeon', 7, 1, '5efdca6a4f71c7235f89eb6fa1acfc34'),
  pack('chierit Bosses', 1, 1, '809544ab3918ea74706c715480763b72'),
];

/** NgSoundA.dc.html: two albums, some of it already wanted or turned down. */
const track = (title: string, album: string, picture: string, durationSeconds: number) => {
  const id = title.toLowerCase().replaceAll(' ', '-');
  const clip = `/api/catalog/media/${id}`;
  const peaks = Array.from({ length: 44 }, (_, at) => 0.3 + ((at * 7) % 10) / 20);
  return asset(id, title, 'music', album, picture, {
    previews: { thumb: art(picture), clip },
    waveform: { url: clip, peaks },
    durationSeconds,
  });
};
const [ABSTRACTION, BARBARIAN] = ['8421bc750aea9f6c1b0c1d3c83da2593', '416a03e6b1fcdfd2bb8030559a1b8c9b'];
const TRACKS: [Asset, string?][] = [
  [track('Three Red Hearts Modern Bits', 'Chiptune', ABSTRACTION, 128), 'want'],
  [track('Three Red Hearts Connected', 'Chiptune', ABSTRACTION, 96)],
  [track('Three Red Hearts Sanctuary', 'Chiptune', ABSTRACTION, 77), 'avoid'],
  [track('Cave of the Dwarf', 'Barbarian Chiptune (Drive)', BARBARIAN, 109), 'want'],
  [track('Smiting the Necromantic Bandit King', 'Barbarian Chiptune (Drive)', BARBARIAN, 14), 'avoid'],
  [track('Heroic Victory 1', 'Barbarian Chiptune (Drive)', BARBARIAN, 79)],
];
const rated = Object.fromEntries(
  TRACKS.flatMap(([{ id, title }, kind]) =>
    kind
      ? [[id, { id, name: title, kind, at: '2026-12-01T11:00:00.000Z', pending: false, item: { id, name: title } }]]
      : [],
  ),
);

/** NgSoundALandscape.dc.html: the names in its pack filter. */
const SOUND_PACKS = [
  { id: 'chiptune', title: 'Abstraction: Chiptune' },
  { id: 'barbarian-chiptune-(drive)', title: 'Barbarian Chiptune (Drive)' },
];

const NAMES: Record<string, string> = {
  visual: 'Visual',
  pixel: 'Pixel art',
  audio: 'Audio',
  music: 'Music',
  chip: 'Chiptune',
};
const level = (path: string[], categories: object[], assets: Asset[] = []) => ({
  trail: path.map((id) => ({ id, label: NAMES[id] ?? id })),
  categories,
  packs: Object.fromEntries(assets.map((item) => [item.pack.id, 3])),
  assets,
  nextCursor: null,
});
const browse = ({ path }: { path: string[] }) => {
  if (path[0] !== 'audio') return level(path, PACKS);
  const next = ['audio', 'music', 'chip'][path.length];
  return next
    ? level(path, [{ id: next, label: NAMES[next], count: TRACKS.length, packs: 2, samples: [] }])
    : level(
        path,
        [],
        TRACKS.map(([item]) => item),
      );
};

const step = (styles: unknown, values: object, arrive: AppFixture['arrive']): AppFixture => ({
  head: '.new-asset-browser',
  post: { '/api/catalog/browser': browse },
  get: { '/api/catalog/style-families': styles, '/api/catalog/packs': { packs: SOUND_PACKS } },
  session: { 'ogm.newGame.1': JSON.stringify({ userId: 'u1', values }) },
  async arrive(page: Page) {
    await arrive(page);
    await page.mouse.move(0, 0);
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  },
});

/** The two steps of New Game that open the asset browser. */
export const newGameAssets = (styles: unknown): Record<string, AppFixture> => ({
  'new-game-assets': step(styles, { choices: { family: { picks: ['pixel-art'] } } }, (page) =>
    page.getByText('chierit Bosses').first().waitFor(timeout),
  ),
  'new-game-sound': step(styles, { soundRatings: rated }, async (page) => {
    const browser = page.locator('.new-asset-browser');
    for (const name of [/^Music/u, /^Chiptune/u]) await browser.getByRole('button', { name }).last().click(timeout);
    await page.getByText('Heroic Victory 1').waitFor(timeout);
  }),
});
