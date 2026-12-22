import { expect, it } from 'vitest';
import type { CatalogFamily, CatalogPack } from '../new/catalog';
import { withLookBackdrop } from './no-editor';

const pack = (id: string, thumbnailUrl: string | null): CatalogPack => ({
  id,
  name: id,
  thumbnailUrl,
  aiGenerated: false,
});
const families: CatalogFamily[] = [
  {
    id: 'stylized-3d',
    label: 'Stylized 3D',
    views: ['3d'],
    creationChoice: true,
    packs: [],
    sets: [
      {
        id: 'kaykit',
        label: 'KayKit',
        pickerFamilies: [],
        vendors: [],
        traits: {},
        packs: [pack('kaykit-dungeon', null), pack('kaykit-forest', '/blobs/forest.webp')],
      },
    ],
  },
  {
    id: 'pixel',
    label: 'Pixel',
    views: ['2d'],
    creationChoice: true,
    packs: [pack('tiny', '/blobs/tiny.webp')],
    sets: [],
  },
];

/* Kevin 2026-12-20 (#3499): "background should be blurred thumbnail bg, not the logo again". */
it('blurs the still of the look picked in New Game behind a game still being created', () => {
  expect(withLookBackdrop({ title: 'Moon', logoUrl: '/logo.png', creationLook: 'kaykit' }, families)).toMatchObject({
    coverUrl: '/blobs/forest.webp',
    logoUrl: '/logo.png',
  });
  expect(withLookBackdrop({ title: 'Moon', creationLook: 'pixel' }, families)).toMatchObject({
    coverUrl: '/blobs/tiny.webp',
  });
});

it('uses the look’s own still when none of its packs has a picture', () => {
  const still = '/api/catalog/style-families/pixel/thumbnail';
  const bare = families.map((family) => ({
    ...family,
    packs: family.packs.map((entry) => ({ ...entry, thumbnailUrl: null })),
    thumbnail: { url: `/api/catalog/style-families/${family.id}/thumbnail`, aiGenerated: false },
  }));
  expect(withLookBackdrop({ title: 'Moon', creationLook: 'pixel' }, bare)).toMatchObject({ coverUrl: still });
});

it('keeps the game’s own thumbnail, and never puts the logo or a stranger’s look behind it', () => {
  const own = { title: 'A', coverUrl: '/thumb.png', creationLook: 'pixel' };
  expect(withLookBackdrop(own, families)).toBe(own);
  const unknown = { title: 'B', logoUrl: '/logo.png', creationLook: 'gone' };
  expect(withLookBackdrop(unknown, families)).toBe(unknown);
  const none = { title: 'C', logoUrl: '/logo.png' };
  expect(withLookBackdrop(none, families)).toBe(none);
  const loading = { title: 'D', creationLook: 'pixel' };
  expect(withLookBackdrop(loading, undefined)).toBe(loading);
});
