import { expect, it } from 'vitest';
import type { GameManifest } from '@ogm/contracts/browser';
import { resolvePaletteThumbnails } from './palette-thumbnails';

const manifest = (urls: (string | undefined)[]): GameManifest => ({
  id: 'game',
  sdk: '*',
  title: 'Game',
  inputs: { actions: {} },
  presentation: { orientation: 'any', minLogical: { w: 320, h: 180 }, fit: 'responsive' },
  view: 'fixed',
  dimension: '3d',
  capabilities: [],
  palette: {
    categories: [],
    items: urls.map((thumbnail, index) => ({
      prefab: `p${index}`,
      label: 'Item',
      category: 'items',
      ...(thumbnail === undefined ? {} : { thumbnail }),
    })),
  },
  tools: [],
  gizmos: {},
  saves: false,
  overrides: { aliases: {}, retired: [] },
});
const thumbnails = (input: GameManifest) => input.palette.items.map((item) => item.thumbnail);
const hash = 'a'.repeat(64);
const previewId = 'preview-12345678-1234-1234-1234-123456789abc';

it('maps build-relative, absolute build and shared art to session-checked URLs without credentials', () => {
  const input = manifest([
    'art/wall.png',
    'https://games.example.test/g/game/build/assets/floor.webp?token=secret',
    `/a/${hash}.png`,
    undefined,
  ]);
  const output = resolvePaletteThumbnails(input, 'https://games.example.test', 'game', 'build', false, 'private-grant');
  expect(thumbnails(output)).toEqual([
    '/api/v1/artifacts/media/d/game/build/art/wall.png',
    '/api/v1/artifacts/media/d/game/build/assets/floor.webp',
    `/api/v1/artifacts/media/d/game/build/a/${hash}.png`,
    undefined,
  ]);
  expect(JSON.stringify(output)).not.toMatch(/private-grant|token=secret/u);
  expect(input.palette.items[0]?.thumbnail).toBe('art/wall.png');
});

it('uses the preview ticket and real preview build id, never an access id', () => {
  const input = manifest(['art/wall.png', `/a/${hash}.webp`]);
  const output = resolvePaletteThumbnails(
    input,
    'https://games.example.test',
    'game',
    previewId,
    true,
    'private-grant',
    123,
  );
  expect(thumbnails(output)).toEqual([
    `/api/v1/artifacts/media/p/game/123/${previewId}/art/wall.png`,
    `/api/v1/artifacts/media/p/game/123/${previewId}/a/${hash}.webp`,
  ]);
  expect(
    thumbnails(
      resolvePaletteThumbnails(input, 'https://games.example.test', 'game', 'pv-capability', true, 'secret', 123),
    ),
  ).toEqual([undefined, undefined]);
  expect(thumbnails(resolvePaletteThumbnails(input, 'https://games.example.test', 'game', previewId, true))).toEqual([
    undefined,
    undefined,
  ]);
});

it('maps absolute asset URLs resolved by the authenticated game frame', () => {
  const origin = 'https://games.example.test';
  const published = manifest([
    new URL('./floor.webp', `${origin}/frame-bootstrap/game/build/assets/entry.js`).href,
    `${origin}/frame-bootstrap/other/build/art/floor.webp`,
    `${origin}/frame-bootstrap/game/other/art/floor.webp`,
  ]);
  expect(thumbnails(resolvePaletteThumbnails(published, origin, 'game', 'build', false))).toEqual([
    '/api/v1/artifacts/media/d/game/build/assets/floor.webp',
    undefined,
    undefined,
  ]);

  const preview = manifest([`${origin}/frame-bootstrap/game/${previewId}/art/wall.png`]);
  expect(thumbnails(resolvePaletteThumbnails(preview, origin, 'game', previewId, true, undefined, 123))).toEqual([
    `/api/v1/artifacts/media/p/game/123/${previewId}/art/wall.png`,
  ]);
});

it('rejects foreign, outside-build, malformed and executable URLs instead of leaving them in the DOM', () => {
  const input = manifest([
    'https://evil.example/art.png',
    '/g/other/build/art.png',
    '/g/game/other/art.png',
    '../../secret.png',
    '/a/not-a-hash.png',
    'art/%2fsecret.png',
    'art/main.js',
    'javascript:alert(1)',
  ]);
  const output = resolvePaletteThumbnails(input, 'https://games.example.test', 'game', 'build', false);
  expect(thumbnails(output)).toEqual(Array(8).fill(undefined));
  expect(output.palette.items.every((item) => !Object.hasOwn(item, 'thumbnail'))).toBe(true);
});

it('preserves data and blob images even when preview identity is unavailable', () => {
  const input = manifest(['data:image/png;base64,AQID', 'blob:https://app.example.test/owned', 'art/wall.png']);
  expect(thumbnails(resolvePaletteThumbnails(input, 'https://games.example.test', 'game', 'pv-secret', true))).toEqual([
    'data:image/png;base64,AQID',
    'blob:https://app.example.test/owned',
    undefined,
  ]);
});

it('encodes scoped Unicode and spaces and preserves uppercase image extensions', () => {
  const input = manifest([
    './art/Café wall.PNG',
    'assets/%E9%9B%AA%20tile.JpEg',
    `https://games.example.test/g/game/build/%E6%98%9F/red%20moon.WEBP`,
    `/a/${hash}.PNG`,
  ]);
  expect(thumbnails(resolvePaletteThumbnails(input, 'https://games.example.test', 'game', 'build', false))).toEqual([
    '/api/v1/artifacts/media/d/game/build/art/Caf%C3%A9%20wall.PNG',
    '/api/v1/artifacts/media/d/game/build/assets/%E9%9B%AA%20tile.JpEg',
    '/api/v1/artifacts/media/d/game/build/%E6%98%9F/red%20moon.WEBP',
    `/api/v1/artifacts/media/d/game/build/a/${hash}.PNG`,
  ]);
});

it('rejects dot traversal, encoded separators, nulls and invalid path encoding before URL normalization', () => {
  const input = manifest([
    'art/../inside.png',
    'art/%2e%2e/inside.png',
    'art/%2Fsecret.PNG',
    'art/%5csecret.PNG',
    'art/null%00.png',
    'art/%E9bad.png',
  ]);
  expect(thumbnails(resolvePaletteThumbnails(input, 'https://games.example.test', 'game', 'build', false))).toEqual(
    Array(6).fill(undefined),
  );
});

it('maps the editor category pictures the same way, and leaves a category its icon without one', () => {
  const input = {
    ...manifest([]),
    editorCategories: ['media/editor/arena.jpg', 'https://elsewhere.example/map.jpg', undefined].map((screenshot) => ({
      ...{ id: 'arena', label: 'Arena', icon: 'swords-crossed', subcategories: [] },
      ...(screenshot && { screenshot }),
    })),
  } as unknown as GameManifest;
  const output = resolvePaletteThumbnails(input, 'https://games.example.test', 'game', 'build', false);
  expect(output.editorCategories!.map(({ screenshot }) => screenshot)).toEqual([
    '/api/v1/artifacts/media/d/game/build/media/editor/arena.jpg',
    undefined,
    undefined,
  ]);
});

it('maps the pictures of an editor category’s cards the same way, under every kind of chip', () => {
  const item = (id: string, thumbnail?: string) => ({
    id,
    label: id,
    data: { hp: 7 },
    ...(thumbnail && { thumbnail }),
  });
  const chips = (picture: (id: string) => string) => [
    { id: 'monsters', label: 'Monsters', kind: 'assets', items: [item('scout', picture('scout')), item('rat')] },
    {
      ...{ id: 'dressing', label: 'Dressing', kind: 'group' },
      subcategories: [
        { id: 'cave', label: 'Cave', kind: 'assets', items: [item('rocks', picture('rocks'))] },
        { id: 'more', label: 'More', kind: 'assets', catalogue: {} },
      ],
    },
    { id: 'fights', label: 'Fights', kind: 'test', items: [item('boss', picture('boss'))] },
    { id: 'rules', label: 'Rules', kind: 'controls', controls: [] },
  ];
  const input = (picture: (id: string) => string) =>
    ({
      ...manifest([]),
      editorCategories: [{ id: 'arena', label: 'Arena', icon: 'dice', subcategories: chips(picture) }],
    }) as unknown as GameManifest;
  const resolve = (doc: GameManifest) =>
    resolvePaletteThumbnails(doc, 'https://games.example.test', 'game', 'build', false).editorCategories![0]!
      .subcategories;
  expect(resolve(input((id) => `media/editor/${id}.webp`))).toEqual(
    chips((id) => `/api/v1/artifacts/media/d/game/build/media/editor/${id}.webp`),
  );
  expect(resolve(input((id) => `https://elsewhere.example/${id}.webp`))).toEqual(chips(() => ''));
});
