import type { AppFixture } from './parity-app-logo.js';

type Page = Parameters<AppFixture['arrive']>[0];
const timeout = { timeout: 10_000 };

/** The previews move with every drawn frame, so from here each frame gets the same time and the picture holds still. */
const hold = (page: Page) =>
  page.evaluate(() => {
    const draw = window.requestAnimationFrame.bind(window);
    const now = document.timeline.currentTime as number;
    window.requestAnimationFrame = (step) => draw(() => step(now));
  });
async function rest(page: Page) {
  await page.mouse.move(0, 0);
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
}
const art = (hash: string) => `/api/catalog/blobs/${hash}${hash}`;
const FILE = '/api/catalog/media/file';

/** One triangle, with an animation for each name: the boards' own models are not in the repository. */
function model(clips: string[] = []): Uint8Array {
  const numbers = new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0, /* times */ 0, 1, /* places */ 0, 0, 0, 0, 0, 0]);
  const accessor = (bufferView: number, count: number, type: string, max: number[]) => ({
    bufferView,
    componentType: 5126,
    count,
    type,
    min: max.map(() => 0),
    max,
  });
  const scene = {
    asset: { version: '2.0' },
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes: [{ mesh: 0 }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }],
    accessors: [accessor(0, 3, 'VEC3', [1, 1, 0]), accessor(1, 2, 'SCALAR', [1]), accessor(2, 2, 'VEC3', [0, 0, 0])],
    bufferViews: [
      { buffer: 0, byteOffset: 0, byteLength: 36 },
      { buffer: 0, byteOffset: 36, byteLength: 8 },
      { buffer: 0, byteOffset: 44, byteLength: 24 },
    ],
    buffers: [{ byteLength: numbers.byteLength }],
    ...(clips.length && {
      animations: clips.map((name) => ({
        name,
        samplers: [{ input: 1, output: 2 }],
        channels: [{ sampler: 0, target: { node: 0, path: 'translation' } }],
      })),
    }),
  };
  const text = JSON.stringify(scene);
  const json = Buffer.from(text.padEnd(Math.ceil(text.length / 4) * 4));
  const word = (...values: number[]) => Buffer.from(new Uint32Array(values).buffer);
  return Buffer.concat([
    word(0x46546c67, 2, 28 + json.length + numbers.byteLength, json.length, 0x4e4f534a),
    json,
    word(numbers.byteLength, 0x004e4942),
    Buffer.from(numbers.buffer),
  ]);
}

/** A quiet sound of so many seconds. */
function sound(seconds: number): Uint8Array {
  const rate = 8000;
  const size = seconds * rate;
  const head = Buffer.alloc(44);
  head.write('RIFF', 0);
  head.writeUInt32LE(36 + size, 4);
  head.write('WAVEfmt ', 8);
  head.writeUInt32LE(16, 16);
  head.writeUInt16LE(1, 20);
  head.writeUInt16LE(1, 22);
  head.writeUInt32LE(rate, 24);
  head.writeUInt32LE(rate, 28);
  head.writeUInt16LE(1, 32);
  head.writeUInt16LE(8, 34);
  head.write('data', 36);
  head.writeUInt32LE(size, 40);
  return Buffer.concat([head, Buffer.alloc(size, 128)]);
}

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
const adventurer = (id: string, title: string, picture: string, rigId?: string) =>
  asset('model', id, title, 'KayKit Adventurers', { rigId, previews: { thumb: art(picture), source: FILE } });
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
      adventurer('knight', 'Knight', '7bf7f1b74ce8842e594ea7e98e34007a'),
      [
        adventurer('mage', 'Mage', '6cf62403be1bf90ad7a1aaa0eb6f40a0'),
        adventurer('barbarian', 'Barbarian', '7f97bea09637d975eab46500bc0e6283'),
        adventurer('rogue', 'Rogue', 'b42b4ec86bfef759cc809c8a6a146dad'),
      ],
      { [FILE]: model() },
    ),
    async arrive(page) {
      await page.getByRole('button', { name: 'Rogue' }).waitFor(timeout);
      await hold(page);
      await page.getByRole('slider', { name: 'Rotation' }).fill('108', timeout);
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
      { [`${FILE}-a`]: sound(78), [`${FILE}-b`]: sound(64) },
    ),
    async arrive(page) {
      await page.getByRole('button', { name: 'Switch A and B at the same time' }).click(timeout);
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
        targetRigId: 'ual',
        clips: clips.map(([name, duration_s, thumb]) => ({ name, duration_s, thumb: art(thumb) })),
      }),
      [adventurer('hero', 'Hero', '0f39ec62dbeca3a9f7e3dc1a6555ae49', 'ual')],
      { [FILE]: model(clips.map(([name]) => name)) },
    ),
    async arrive(page) {
      await page.locator('.ogm-animation-clips button').nth(1).click(timeout);
      await page.getByRole('button', { name: 'Hero' }).waitFor(timeout);
      await hold(page);
      await page.getByRole('slider').first().fill('0.6', timeout);
      await rest(page);
    },
  },
  'asset-map': {
    head: 'h1',
    post: {},
    get: opened(
      asset('map', 'town', 'Town hall', 'CC3+ Cities', {
        license: 'Reference',
        rights: { uses: ['style-reference', 'vision-input'], attribution: null },
        previews: { thumb: art('951704ea5396212aaf4a733f08f22ece') },
      }),
      [],
    ),
    async arrive(page) {
      for (const at of [150, 200, 250]) {
        await page.getByRole('button', { name: 'Zoom in' }).click(timeout);
        await page.getByText(`${at}%`).waitFor(timeout);
      }
      await rest(page);
    },
  },
};
