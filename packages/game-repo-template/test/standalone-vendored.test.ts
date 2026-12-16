import { createHash } from 'node:crypto';

import { describe, expect, it } from 'vitest';

import { renderStandaloneTemplate, type StandaloneCtx } from '../src/index.js';
import { fakePin } from './standalone-pin.js';

const ctx: StandaloneCtx = {
  slug: 'lantern',
  title: 'Lantern',
  repo: 'example/lantern',
  port: 4210,
  pin: fakePin,
};

describe('standalone game-owned assets', () => {
  it.each(['generated', 'agent-generated', 'upstream', 'derived from fixture'])(
    'records a vendored asset with %s provenance',
    (source) => {
      const bytes = new TextEncoder().encode('game-owned sheet');
      const asset = {
        id: 't3:lantern/art/sheet.png',
        sha256: createHash('sha256').update(bytes).digest('hex'),
        path: 'art/sheet.png',
        source: 'vendored' as const,
        license: 'CC0-1.0',
        rights: {
          uses: ['in-game' as const],
          audience: 'public' as const,
          redistribution: 'free' as const,
          attribution: null,
        },
        credit: {
          pack: 'lantern',
          title: 'Lantern artwork',
          licenseSource: 'game',
          attribution: 'none required',
          source: { label: source },
        },
        ...(source.startsWith('derived from ') ? { derived_from: ['t1:fixture/item@1'] } : {}),
        added: '2026-12-15',
      };
      const result = renderStandaloneTemplate({
        ...ctx,
        assets: [asset],
        vendoredFiles: [{ path: asset.path, content: bytes }],
      });
      const lock = result.files.find((file) => file.path === 'assets.lock.json')?.content;
      expect(typeof lock).toBe('string');
      expect(JSON.parse(lock as string).assets).toEqual([asset]);
      expect(result.files.find((file) => file.path === asset.path)).toEqual({ path: asset.path, content: bytes });
      const restricted = {
        ...asset,
        id: 't3:lantern/a',
        source: 'blob' as const,
        rights: { ...asset.rights, redistribution: 'in-build' as const },
      };
      expect(() =>
        renderStandaloneTemplate({
          ...ctx,
          assets: [restricted, asset],
          vendoredFiles: [{ path: asset.path, content: bytes }],
        }),
      ).toThrow(/restricted/i);
      expect(() => renderStandaloneTemplate({ ...ctx, assets: [asset] })).toThrow(/missing/i);
      expect(() =>
        renderStandaloneTemplate({ ...ctx, assets: [asset], vendoredFiles: [{ path: asset.path, content: 'wrong' }] }),
      ).toThrow(/sha256/i);
      expect(() =>
        renderStandaloneTemplate({
          ...ctx,
          assets: [{ ...asset, path: 'src' }],
          vendoredFiles: [{ path: 'src', content: bytes }],
        }),
      ).toThrow(/collides/i);
      const sibling = { ...asset, id: `${asset.id}-backup`, path: `${asset.path}-backup` };
      const nested = { ...asset, id: `${asset.id}/inside`, path: `${asset.path}/inside` };
      expect(() =>
        renderStandaloneTemplate({
          ...ctx,
          assets: [asset, sibling, nested],
          vendoredFiles: [
            { path: asset.path, content: bytes },
            { path: sibling.path, content: bytes },
            { path: nested.path, content: bytes },
          ],
        }),
      ).toThrow(/collides/i);
      expect(() =>
        renderStandaloneTemplate({ ...ctx, assets: [{ ...asset, id: 't1:pack/art/sheet@1', source: 'library' }] }),
      ).toThrow();
      expect(() => renderStandaloneTemplate({ ...ctx, assets: [{ ...asset, credit: undefined }] })).toThrow();
      expect(() =>
        renderStandaloneTemplate({
          ...ctx,
          assets: [{ ...asset, rights: { ...asset.rights, redistribution: 'none' } }],
        }),
      ).toThrow();
    },
  );
});
