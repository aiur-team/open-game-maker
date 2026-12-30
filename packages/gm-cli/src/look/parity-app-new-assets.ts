import { BoardPicture, type AppFixture } from './parity-app-logo.js';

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

/** ABNewGame.dc.html: the packs of the chosen look, each with the name and pack of its starting pick. */
const pack = (label: string, count: number, packs: number, first: [string, string], pictures: string[]) => {
  const id = label.toLowerCase().replaceAll(' ', '-');
  return {
    ...{ id, label, count, packs },
    samples: pictures.map((picture, at) =>
      asset(`${id}-${at}`, at ? label : first[0], 'sprite', at ? label : first[1], picture),
    ),
  };
};
const PACKS = [
  {
    ...pack(
      'SSI (SmallScaleInt)',
      21,
      6,
      ['Knight', 'SSI 2D HD Character Knight'],
      ['d5643adb720286764f0cf965c93dcf50'],
    ),
    ours: true,
  },
  pack(
    'Kenney Tiny Dungeon',
    7,
    1,
    ['Wizard', 'Kenney Tiny Dungeon'],
    [
      'ea425f4668d97202edb148ea0e706141',
      '5efdca6a4f71c7235f89eb6fa1acfc34',
      '0b64ee018d92ea1974e1ea139849fb9b',
      '09e593dd162142b161029f1864a15acb',
    ],
  ),
  pack('chierit Bosses', 1, 1, ['Minotaur', 'chierit Boss Minotaur'], ['809544ab3918ea74706c715480763b72']),
];
/** The board shows SSI by its cover, which the app takes from the showcase of the isometric look. */
const COVER = '/api/catalog/style-sets/ssi/cover.png';
const covered = (styles: { id: string }[]) =>
  styles.map((style) =>
    style.id === 'isometric-2d'
      ? {
          ...style,
          sets: [{ ...PACKS[0], packs: [], traits: {}, showcase: { stops: [{ region: { posterUrl: COVER } }] } }],
        }
      : style,
  );

/** NgSoundA.dc.html: three albums, some of it already wanted or turned down. The waves are the board's own. */
const track = (title: string, album: string, picture: string, durationSeconds: number, wave: string) => {
  const id = title.toLowerCase().replaceAll(' ', '-');
  const clip = `/api/catalog/media/${id}`;
  const peaks = wave.split(' ').map((peak) => Number(peak) / 1000);
  return asset(id, title, 'music', album, picture, {
    previews: { thumb: art(picture), clip },
    waveform: { url: clip, peaks },
    durationSeconds,
  });
};
const abstraction = ['Chiptune', '8421bc750aea9f6c1b0c1d3c83da2593'] as const;
const barbarian = ['Barbarian Chiptune (Drive)', '416a03e6b1fcdfd2bb8030559a1b8c9b'] as const;
const platformer = ['16-Bit Action Platformer', '21630481bfc8d7e367503dd0d88307fd'] as const;
const WAVES = {
  modern:
    '750 655 620 840 633 585 550 565 550 633 485 400 425 355 400 345 425 355 425 435 505 470 680 585 655 610 920 895 700 815 830 655 645 610 530 530 518 390 380 335 355 415 460 470',
  connected:
    '495 495 750 815 680 600 910 665 780 815 860 690 620 600 495 450 415 380 355 355 335 355 390 460 530 450 665 725 680 665 715 815 920 895 840 645 815 585 565 610 450 390 400 435',
  sanctuary:
    '370 370 335 425 370 450 470 470 575 680 795 735 770 805 840 895 715 645 633 680 620 505 530 470 380 400 335 415 415 390 400 495 505 600 600 780 585 690 690 665 910 735 875 665',
  cave: '680 560 165 650 670 230 535 780 245 525 800 250 630 905 530 745 945 725 735 960 730 775 925 875 635 900 730 595 835 860 700 855 940 700 850 1000 735 770 890 540 730 960 565 615 615 215 270 445 280 35',
  smiting:
    '655 410 415 410 450 480 860 950 850 600 595 600 605 725 865 1000 915 635 560 515 745 560 350 275 185 100 55 35 35 35 35 35 35 35 35 35 35 35 35 35 35 35 35 35 35 35 35 35 35 35',
  heroic:
    '245 645 650 720 605 535 725 740 700 815 790 740 510 770 830 925 810 935 990 885 940 910 855 880 580 740 840 910 805 935 1000 890 970 945 870 905 855 880 815 805 885 865 525 75 35 35 35 35 35 35',
  back: '545 690 705 715 910 945 915 945 920 940 880 925 900 900 900 875 935 915 920 905 925 950 980 915 890 900 1000 755 720 720 680 755 670 740 890 920 875 880 925 920 905 915 935 945 995 910 900 890 955 330',
  achieving:
    '595 670 695 690 675 760 840 930 810 895 880 890 900 875 885 875 890 890 955 865 875 890 860 880 1000 670 665 705 670 715 645 635 765 600 735 810 910 875 890 920 970 855 885 890 845 960 890 750 710 285',
  enemy:
    '700 585 670 680 605 650 820 675 790 825 695 825 850 590 675 655 620 670 800 735 775 750 780 735 1000 910 910 935 930 900 905 835 685 700 805 705 695 910 890 930 960 880 930 920 720 755 730 715 745 795',
};
const TRACKS: [Asset, string?][] = [
  [track('Three Red Hearts Modern Bits', ...abstraction, 128, WAVES.modern), 'want'],
  [track('Three Red Hearts Connected', ...abstraction, 96, WAVES.connected)],
  [track('Three Red Hearts Sanctuary', ...abstraction, 77, WAVES.sanctuary), 'avoid'],
  [track('Cave of the Dwarf', ...barbarian, 109, WAVES.cave), 'want'],
  [track('Smiting the Necromantic Bandit King', ...barbarian, 14, WAVES.smiting), 'avoid'],
  [track('Heroic Victory 1', ...barbarian, 79, WAVES.heroic)],
  [track('Back Into Action 16-bit', ...platformer, 148, WAVES.back)],
  [track('Achieving Victory 16-bit', ...platformer, 118, WAVES.achieving), 'want'],
  [track('Enemy Ahead 16-bit', ...platformer, 122, WAVES.enemy)],
];
const rated = Object.fromEntries(
  TRACKS.flatMap(([{ id, title }, kind]) =>
    kind
      ? [[id, { id, name: title, kind, at: '2026-12-01T11:00:00.000Z', pending: false, item: { id, name: title } }]]
      : [],
  ),
);

/** NgSoundALandscape.dc.html: the names in its pack filter; the albums' second lines come from the vendors. */
const SOUND_PACKS = [
  { id: 'chiptune', title: 'Abstraction: Chiptune', vendor: 'abstraction' },
  { id: 'barbarian-chiptune-(drive)', title: 'Barbarian Chiptune (Drive)', vendor: 'barbarian-chiptune' },
  { id: '16-bit-action-platformer', title: '16-Bit Action Platformer' },
];

const NAMES: Record<string, string> = {
  visual: 'Visual',
  pixel: 'Pixel art',
  audio: 'Audio',
  music: 'Music',
  chip: 'Chiptune',
};
type Category = { id: string; label: string; count: number; packs: number; ours?: boolean; samples: Asset[] };
const level = (path: string[], categories: Category[], packs: Record<string, number>, assets: Asset[] = []) => ({
  trail: path.map((id) => ({ id, label: NAMES[id] ?? id })),
  ...{ categories, packs, assets, nextCursor: null },
});
const songs = TRACKS.map(([item]) => item);
const folder = (id: string, label: string, count: number, packs: number): Category => ({
  ...{ id, label, count, packs, samples: [] },
});
const SOUNDS = [
  [folder('music', 'Music', 20, 7)],
  [
    folder('dark', 'Dark & tense', 6, 2),
    folder('chip', 'Chiptune', 9, 3),
    folder('epic', 'Epic choral', 2, 1),
    folder('calm', 'Calm', 3, 1),
  ],
];
const browse = ({ path, packs }: { path: string[]; packs?: string[] }) => {
  // The board has no effects among its looks.
  if (path[0] === 'vfx') return level(path, [], {});
  if (path[0] !== 'audio') return level(path, PACKS, Object.fromEntries(PACKS.map(({ id, count }) => [id, count])));
  const albums = Object.fromEntries(songs.map((song) => [song.pack.id, 3]));
  // The pack filter asks for the pictures of one pack.
  if (packs)
    return level(
      path,
      [],
      albums,
      songs.filter((song) => packs.includes(song.pack.id)),
    );
  return SOUNDS[path.length - 1] ? level(path, SOUNDS[path.length - 1]!, albums) : level(path, [], albums, songs);
};

const step = (styles: { id: string }[], values: object, arrive: AppFixture['arrive']): AppFixture => ({
  head: '.new-asset-browser',
  post: { '/api/catalog/browser': browse },
  get: {
    '/api/catalog/style-families': covered(styles),
    [COVER]: new BoardPicture('/_blob/4397239b4a70c07cea6dc50c5900adb2'),
    '/api/catalog/packs': { packs: [...PACKS.map(({ id, label }) => ({ id, title: label })), ...SOUND_PACKS] },
  },
  session: { 'ogm.newGame.1': JSON.stringify({ userId: 'u1', values }) },
  async arrive(page: Page) {
    await arrive(page);
    await page.mouse.move(0, 0);
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  },
});

/** The two steps of New Game that open the asset browser. */
export const newGameAssets = (styles: { id: string }[]): Record<string, AppFixture> => ({
  'new-game-assets': step(styles, { choices: { family: { picks: ['pixel-art'] } } }, (page) =>
    page
      .getByRole('button', { name: /chierit Bosses/iu })
      .last()
      .waitFor(timeout),
  ),
  'new-game-sound': step(styles, { soundRatings: rated }, async (page) => {
    const browser = page.locator('.new-asset-browser');
    for (const name of [/^Music/u, /^Chiptune/u]) await browser.getByRole('button', { name }).last().click(timeout);
    await page.getByText('Heroic Victory 1').waitFor(timeout);
  }),
});
