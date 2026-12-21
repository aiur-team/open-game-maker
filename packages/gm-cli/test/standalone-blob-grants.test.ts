import { createHash } from 'node:crypto';
import { chmodSync, mkdirSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

import { standaloneBlobGrants, standalonePublishGrants } from '../src/standalone-blob-grants.js';
import { testTempDir as tempDir } from '../../../scripts/test/temp-directories.js';

const repo = { owner: 'Example', name: 'Standalone' };
const game = { gameId: 'g_demo', slug: 'demo', repo };
const hash = 'a'.repeat(64);
const rights = { uses: ['in-game'], audience: 'private', redistribution: 'in-build', attribution: null };

function fixture() {
  const home = tempDir('standalone-grants-');
  const repoHash = createHash('sha256').update('example/standalone').digest('hex');
  const dir = join(home, '.config/ogm/blob-grants', repoHash);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const path = join(dir, 'g_demo.json');
  const save = (document: object) => writeFileSync(path, JSON.stringify(document), { mode: 0o600 });
  const document = {
    version: 1,
    gameId: game.gameId,
    slug: game.slug,
    repo: 'example/standalone',
    blobs: [{ sha256: hash, license: 'fixture', rights }],
  };
  return { home, path, save, document };
}

describe('standalone host blob grants', () => {
  it('accepts only the independently granted hashes for the registered game', async () => {
    const { home, save, document } = fixture();
    save(document);
    const grants = await standaloneBlobGrants(home, game);
    expect(grants.get(hash)).toEqual({ license: 'fixture', rights });
    expect(grants.size).toBe(1);
    await expect(standaloneBlobGrants(home, { ...game, slug: 'another' })).rejects.toThrow('identity');
    await expect(standaloneBlobGrants(home, { ...game, gameId: 'g_other' })).resolves.toEqual(new Map());
  });

  it('requires the host registry and the registered checkout before an operator publish can stage grants', async () => {
    const { home, save, document } = fixture();
    const checkout = join(home, 'game');
    const otherCheckout = join(home, 'other');
    mkdirSync(checkout);
    mkdirSync(otherCheckout);
    const registered = { ...game, checkout };
    const origin = () => 'https://github.com/Example/Standalone.git';
    const env = { OGM_DATA_DIR: '/registry' };
    await expect(standalonePublishGrants(home, registered, {}, otherCheckout, () => '')).resolves.toEqual(new Map());
    save(document);
    await expect(standalonePublishGrants(home, registered, {}, checkout, origin)).rejects.toThrow('host game registry');
    await expect(standalonePublishGrants(home, registered, env, otherCheckout, origin)).rejects.toThrow(
      'registered checkout and repository origin',
    );
    await expect(
      standalonePublishGrants(home, registered, env, checkout, () => 'https://github.com/Example/Other.git'),
    ).rejects.toThrow('registered checkout and repository origin');
    await expect(standalonePublishGrants(home, registered, env, checkout, origin)).resolves.toEqual(
      await standaloneBlobGrants(home, game),
    );
  });

  it('rejects a writable, linked, malformed, or conflicting grant', async () => {
    const { home, path, save, document } = fixture();
    save(document);
    chmodSync(path, 0o644);
    await expect(standaloneBlobGrants(home, game)).rejects.toThrow('mode 0600');
    chmodSync(path, 0o600);
    save({ ...document, blobs: [document.blobs[0], { ...document.blobs[0], license: 'different' }] });
    await expect(standaloneBlobGrants(home, game)).rejects.toThrow('duplicate');
    save({ ...document, blobs: [{ ...document.blobs[0], sha256: 'invalid' }] });
    await expect(standaloneBlobGrants(home, game)).rejects.toThrow('invalid');
    const other = `${path}.other`;
    writeFileSync(other, '{}', { mode: 0o600 });
    const linkedHome = tempDir('standalone-grant-link-');
    const repoHash = createHash('sha256').update('example/standalone').digest('hex');
    const linkedDir = join(linkedHome, '.config/ogm/blob-grants', repoHash);
    mkdirSync(linkedDir, { recursive: true, mode: 0o700 });
    symlinkSync(other, join(linkedDir, 'g_demo.json'));
    await expect(standaloneBlobGrants(linkedHome, game)).rejects.toThrow();
  });
});
