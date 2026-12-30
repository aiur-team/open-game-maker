import type { AppFixture } from './parity-app-logo.js';
import { ANIMATION_VIEW, barSound, MODEL_VIEW, pictureModel } from './parity-app-models.js';

type Page = Parameters<AppFixture['arrive']>[0];
const timeout = { timeout: 10_000 };

/** Three frames: one already on its way with its own time, one that steps to the held time, and one that stands still. */
const settle = (page: Page) =>
  page.evaluate(async () => {
    for (let frame = 0; frame < 3; frame++) await new Promise((done) => window.requestAnimationFrame(done));
  });
/** The previews move with every drawn frame, so from here each frame gets the same time and the picture holds still. */
async function hold(page: Page) {
  await page.evaluate(() => {
    const draw = window.requestAnimationFrame.bind(window);
    const now = document.timeline.currentTime as number;
    window.requestAnimationFrame = (step) => draw(() => step(now));
  });
  await settle(page);
}
async function rest(page: Page) {
  await page.mouse.move(0, 0);
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
}
const art = (hash: string) => `/api/catalog/blobs/${hash}${hash}`;
const FILE = '/api/catalog/media/file';

/** The Knight's part of its 512 px still, which the board draws 360 px wide around 44% of the stage's height. */
const KNIGHT_STILL = '7bf7f1b74ce8842e594ea7e98e34007a';
const KNIGHT = { left: 181, top: 129, right: 352, bottom: 381 };
const knight = () => {
  const px = (at: number, start: number) => start + (at * 360) / 512;
  const [left, top] = [181 - 180, 420 * 0.44 - 180];
  return pictureModel(
    MODEL_VIEW,
    {
      left: px(KNIGHT.left, left),
      top: px(KNIGHT.top, top),
      right: px(KNIGHT.right, left),
      bottom: px(KNIGHT.bottom, top),
    },
    { left: KNIGHT.left / 512, top: KNIGHT.top / 512, right: KNIGHT.right / 512, bottom: KNIGHT.bottom / 512 },
    3.2,
    (108 * Math.PI) / 180,
  );
};
/** The square still covers the whole stage, so its top and bottom are cut. */
const swordsman = (names: string[]) => {
  const cut = (362 - 330) / 2 / 362;
  const stage = { left: 0, top: 0, right: 362, bottom: 330 };
  return pictureModel(ANIMATION_VIEW, stage, { left: 0, top: cut, right: 1, bottom: 1 - cut }, 1, 0, names);
};
/** The heights (%) of the board's bars. */
const A_BARS = [
  68, 45, 33, 24, 32, 22, 45, 48, 15, 46, 57, 28, 52, 68, 64, 26, 17, 37, 14, 18, 68, 20, 34, 61, 31, 35, 68, 42, 18,
  54, 61, 24, 29, 43, 26, 50, 55, 26, 37, 32, 48, 17, 19, 70, 18, 54, 82, 13, 24, 80, 17, 21, 70, 52, 36, 20,
];
const B_BARS = [
  32, 18, 24, 32, 35, 26, 53, 71, 34, 39, 44, 15, 34, 81, 29, 23, 67, 41, 41, 20, 42, 34, 27, 63, 21, 38, 55, 37, 15,
  27, 31, 27, 48, 25, 41, 19, 19, 51, 18, 71, 67, 21, 28, 30, 25, 48, 38, 53, 29, 21, 65, 21, 72, 41, 43, 35,
];

const asset = (kind: string, id: string, title: string, pack: string, more: object) => ({
  id,
  title,
  kind,
  pack: { id: 'pack', title: pack },
  license: 'CC0',
  rights: { uses: ['in-game', 'style-reference', 'vision-input'], attribution: null },
  aiGenerated: false,
  usedIn: [],
  previews: {},
  ...more,
});
const opened = (first: ReturnType<typeof asset>, others: object[], files: Record<string, Uint8Array> = {}) => ({
  '/api/v1/me': { user: { id: 'u1', email: 'kim@example.com' }, platformRole: 'none', capability: 'creator' },
  '/api/v1/me/review-games': { games: [] },
  '/api/v1/games': { games: [] },
  '/api/v1/jobs': { jobs: [] },
  [`/api/catalog/assets/${first.id}`]: first,
  '/api/catalog/assets': { assets: [first, ...others], facets: {}, nextCursor: null },
  ...files,
});

/** CatModel.dc.html: the Knight, then three more of its pack. */
const adventurer = (id: string, title: string, picture: string, rigId?: string, more = {}) =>
  asset('model', id, title, 'KayKit Adventurers', { rigId, previews: { thumb: art(picture), source: FILE }, ...more });
/** CatAudio.dc.html: two tracks to compare, then three more. */
const track = (id: string, title: string, durationSeconds: number) =>
  asset('music', id, title, 'Abstraction Music Loops', { previews: { clip: `${FILE}-${id}` }, durationSeconds });
/** CatAnim.dc.html: one pack's clips; the second one is open. */
const clips = [
  ['Sword idle', 1.6, 'acc29ee012770d5dbd4c93ef3fdbc5d3'],
  ['Sword attack', 1.3, '0333ae1784bf9eda4605a2ddf38e5666'],
  ['Punch jab', 0.7, '1523a3de94e0a1bb4eeedba56f8c29b6'],
  ['Roll', 1.1, 'c7d33d7df3f724e59bd28c2f6d104ed6'],
  ['Spell cast', 1.4, 'f5d4c8f1820d03fc6687f075660a5f51'],
  ['Death', 2, 'c6e4ed9f5d95118a6c9765a81111f8b9'],
] as const;

/** One asset of each kind that has a board. */
export const ASSET_FIXTURES: Record<string, AppFixture> = {
  'asset-model': {
    head: 'h1',
    post: {},
    get: opened(
      adventurer('knight', 'Knight', KNIGHT_STILL, undefined, {
        sourceResources: [{ path: 'picture', url: art(KNIGHT_STILL) }],
      }),
      [
        adventurer('mage', 'Mage', '6cf62403be1bf90ad7a1aaa0eb6f40a0'),
        adventurer('barbarian', 'Barbarian', '7f97bea09637d975eab46500bc0e6283'),
        adventurer('rogue', 'Rogue', 'b42b4ec86bfef759cc809c8a6a146dad'),
      ],
      { [FILE]: knight() },
    ),
    async arrive(page) {
      await page.getByRole('button', { name: 'Rogue' }).waitFor(timeout);
      await hold(page);
      await page.getByRole('slider', { name: 'Rotation' }).fill('108', timeout);
      await settle(page);
      await rest(page);
    },
  },
  'asset-sound': {
    head: 'h1',
    post: {},
    get: opened(
      track('a', 'Sketchbook 2024-01-24', 78),
      [
        track('b', 'Sketchbook 2024-02-21', 64),
        track('c', 'Sketchbook 2024-02-07', 52),
        track('d', 'Sketchbook 2024-02-14 L01', 91),
        track('e', 'Sketchbook 2023-11-29', 47),
      ],
      { [`${FILE}-a`]: barSound(78, A_BARS), [`${FILE}-b`]: barSound(64, B_BARS) },
    ),
    async arrive(page) {
      await page.getByRole('button', { name: 'Switch A and B at the same time' }).click(timeout);
      await page.getByRole('button', { name: 'Play', exact: true }).click(timeout);
      await page.getByRole('button', { name: 'Pause', exact: true }).waitFor(timeout);
      await page.evaluate(() => (window.requestAnimationFrame = () => 0));
      await page.getByRole('slider', { name: 'Scrub Sketchbook 2024-02-21' }).fill('31', timeout);
      await rest(page);
    },
  },
  'asset-animation': {
    head: 'h1',
    post: {},
    get: opened(
      asset('animation', 'sword', 'Sword attack', 'Quaternius UAL', {
        previews: { source: FILE },
        sourceResources: [{ path: 'picture', url: art('0333ae1784bf9eda4605a2ddf38e5666') }],
        targetRigId: 'ual',
        clips: clips.map(([name, duration_s, thumb]) => ({ name, duration_s, thumb: art(thumb) })),
      }),
      [adventurer('hero', 'Hero', '0f39ec62dbeca3a9f7e3dc1a6555ae49', 'ual')],
      { [FILE]: swordsman(clips.map(([name]) => name)) },
    ),
    async arrive(page) {
      await page.locator('.ogm-animation-clips button').nth(1).click(timeout);
      await page.getByRole('button', { name: 'Hero' }).waitFor(timeout);
      await hold(page);
      await page.getByRole('slider').first().fill('0.6', timeout);
      await settle(page);
      await rest(page);
    },
  },
  'asset-map': {
    head: 'h1',
    post: {},
    get: opened(
      asset('map', 'town', 'Rothenburg town hall', 'CC3+ Cities · lower attic', {
        license: 'Reference',
        rights: { uses: ['style-reference', 'vision-input'], attribution: null },
        previews: { thumb: art('951704ea5396212aaf4a733f08f22ece') },
      }),
      [],
    ),
    // The board draws the map 820 px wide and 210 px to the left, which is 112% on a 390x844 screen; its "250%" is not
    // the view it shows. Two fingers and a drag bring the app to the same view, so the picture and the frame compare.
    async arrive(page) {
      const cdp = await page.context().newCDPSession(page);
      const fingers = (type: 'touchStart' | 'touchMove' | 'touchEnd', ...ys: number[]) =>
        cdp.send('Input.dispatchTouchEvent', { type, touchPoints: ys.map((y, id) => ({ x: 120, y, id })) });
      await fingers('touchStart', 200, 621);
      await fingers('touchMove', 200, 672);
      await fingers('touchEnd');
      await page.getByText('112%').waitFor(timeout);
      await page.mouse.move(120, 400);
      await page.mouse.down();
      await page.mouse.move(125, 391);
      await page.mouse.up();
      await rest(page);
    },
  },
};
