import { createHash } from 'node:crypto';
import { chmodSync, mkdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

import {
  anyFileGrants,
  hasFileGrants,
  HostGrantError,
  hostFileGrants,
  mayUseFileGrants,
  reliesOnFileGrants,
  reviewedHistory,
  standaloneBlobGrants,
  standalonePublishGrants,
} from '../src/host-grants.js';
import { writeHostGrants } from '../../../scripts/test/host-grant-file.js';
import { testTempDir as tempDir } from '../../../scripts/test/temp-directories.js';

const repo = { owner: 'Example', name: 'Standalone' };
const game = { gameId: 'g_demo', slug: 'demo', repo };
const hash = 'a'.repeat(64);
const rights = { uses: ['in-game'], audience: 'private', redistribution: 'in-build', attribution: null };
const audience = { listed: false, instanceAudience: 'private', repoVisibility: 'private' } as const;
const identity = { gameId: game.gameId, slug: game.slug, repo: 'example/standalone' };
const file = { path: 'data/places.lua', sha256: hash, allow: 'street-address' };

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
    const registered = { ...game, ...audience, checkout };
    const origin = () => 'https://github.com/Example/Standalone.git';
    const env = { OGM_DATA_DIR: '/registry' };
    await expect(standalonePublishGrants(home, registered, {}, otherCheckout, () => '')).resolves.toEqual({
      blobs: new Map(),
    });
    save(document);
    await expect(standalonePublishGrants(home, registered, {}, checkout, origin)).rejects.toThrow('host game registry');
    await expect(standalonePublishGrants(home, registered, env, otherCheckout, origin)).rejects.toThrow(
      'registered checkout and repository origin',
    );
    await expect(
      standalonePublishGrants(home, registered, env, checkout, () => 'https://github.com/Example/Other.git'),
    ).rejects.toThrow('registered checkout and repository origin');
    const blobs = await standaloneBlobGrants(home, game);
    await expect(standalonePublishGrants(home, registered, env, checkout, origin)).resolves.toEqual({ blobs });
    save({ ...document, blobs: [], files: [{ ...file, basis: 'made-up game' }] });
    await expect(standalonePublishGrants(home, registered, env, otherCheckout, origin)).rejects.toThrow(
      'registered checkout and repository origin',
    );
    await expect(standalonePublishGrants(home, registered, env, checkout, origin)).resolves.toEqual({
      blobs: new Map(),
      files: [file],
    });
    await expect(
      standalonePublishGrants(home, { ...registered, listed: true }, env, checkout, origin),
    ).resolves.toEqual({ blobs: new Map() });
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

describe('host file grants', () => {
  it('apply only while the game, its repository and the instance are private, and stop at once when revoked', () => {
    const home = tempDir('file-grants-');
    const path = writeHostGrants(home, identity, [file]);
    expect(hostFileGrants(home, { ...game, ...audience })).toEqual([file]);
    expect(hostFileGrants(home, { ...game, ...audience, listed: true })).toBeUndefined();
    expect(hostFileGrants(home, { ...game, ...audience, instanceAudience: 'public' })).toBeUndefined();
    expect(hostFileGrants(home, { ...game, ...audience, repoVisibility: 'public' })).toBeUndefined();
    expect(hostFileGrants(home, { ...game, ...audience, gameId: 'g_other' })).toBeUndefined();
    expect(hostFileGrants(home, { ...game, ...audience, repo: { owner: 'example', name: 'other' } })).toBeUndefined();
    writeHostGrants(home, identity, []);
    expect(hostFileGrants(home, { ...game, ...audience })).toEqual([]);
    rmSync(path);
    expect(hostFileGrants(home, { ...game, ...audience })).toBeUndefined();
  });

  it('treat a broken file as a host fault, never as no grant', () => {
    const home = tempDir('file-grants-broken-');
    const check = () => hostFileGrants(home, { ...game, ...audience });
    const now = () => hasFileGrants(home, { gameId: game.gameId, slug: game.slug, ...repo });
    const path = writeHostGrants(home, identity, [{ ...file, allow: 'everything' }]);
    expect(check).toThrow('invalid standalone grant file');
    writeHostGrants(home, identity, [{ ...file, sha256: 'a' }]);
    expect(check).toThrow('invalid standalone grant file');
    for (const basis of [undefined, ' ']) {
      writeHostGrants(home, identity, [{ ...file, basis }]);
      expect(check).toThrow('invalid standalone grant file');
    }
    writeFileSync(path, '{');
    expect(check).toThrow('invalid standalone grant file');
    writeHostGrants(home, identity, [file]);
    chmodSync(path, 0o644);
    expect(check).toThrow('mode 0600');
    expect([now(), anyFileGrants(home, identity.repo), anyFileGrants(home)]).toEqual([true, true, true]);
    chmodSync(path, 0o600);
    chmodSync(join(home, '.config/ogm/blob-grants'), 0o755);
    expect(check).toThrow('private and owned by the host');
  });

  it('never name the host path of a file they cannot open', () => {
    const home = tempDir('file-grants-path-');
    const path = writeHostGrants(home, identity, [file]);
    rmSync(path);
    symlinkSync(join(home, 'elsewhere'), path);
    const check = () => hostFileGrants(home, { ...game, ...audience });
    expect(check).toThrow(HostGrantError);
    expect(check).toThrow(/^host grants are unavailable$/u);
  });

  it('are found for one game, one repository or the whole host, and a blob grant is not one', () => {
    const home = tempDir('file-grants-any-');
    const registered = { gameId: game.gameId, slug: game.slug, ...repo };
    expect(hasFileGrants(home, registered)).toBe(false);
    expect(anyFileGrants(home)).toBe(false);
    writeHostGrants(home, identity, []);
    expect(hasFileGrants(home, registered)).toBe(false);
    expect(anyFileGrants(home)).toBe(false);
    writeHostGrants(home, identity, [file]);
    expect(hasFileGrants(home, registered)).toBe(true);
    expect(hasFileGrants(home, { ...registered, gameId: 'g_other' })).toBe(false);
    expect(hasFileGrants(home, { ...registered, owner: null })).toBe(false);
    expect(anyFileGrants(home)).toBe(true);
    expect(anyFileGrants(home, identity.repo)).toBe(true);
    expect(anyFileGrants(home, 'example/other')).toBe(false);
    // A folder link that leads nowhere sorts first here, and must not end the search with a "no".
    symlinkSync(join(home, 'gone'), join(home, '.config/ogm/blob-grants/0'));
    expect(anyFileGrants(home)).toBe(true);
  });

  it('count as used by any build that does not say otherwise, once the game had one', () => {
    const clean = JSON.stringify({ entries: [], hostFileGrants: false });
    expect(mayUseFileGrants(clean)).toBe(false);
    for (const notes of [null, undefined, '', '{', 'null', '{}', '{"hostFileGrants":true}', '{"hostFileGrants":0}'])
      expect(mayUseFileGrants(notes), String(notes)).toBe(true);

    const home = tempDir('file-grants-past-');
    const served = (...notes: (string | null)[]) => JSON.stringify(notes);
    const registered = { gameId: game.gameId, slug: game.slug, ...repo };
    const relies = (recorded: number, ...notes: (string | null)[]) =>
      reliesOnFileGrants(home, { ...registered, recorded, served: served(...notes) });
    expect(relies(0, null)).toBe(false);
    expect(relies(1)).toBe(false);
    expect(relies(1, clean, clean)).toBe(false);
    expect(relies(1, clean, null)).toBe(true);
    writeHostGrants(home, identity, [file]);
    expect(relies(0, clean)).toBe(true);
  });
});

describe('the reviewed files of a game’s history', () => {
  const directory = (home: string) => join(home, '.config/ogm/reviewed-history');
  const list = { version: 1, gameId: 'g_demo', files: [{ path: 'old/a.patch', sha256: hash, basis: 'public author' }] };
  function host(document: object, mode = 0o600) {
    const home = tempDir('reviewed-history-');
    mkdirSync(directory(home), { recursive: true, mode: 0o700 });
    writeFileSync(join(directory(home), 'g_demo.json'), JSON.stringify(document), { mode });
    return home;
  }

  it('lists files for one game only, and makes no grant of them', () => {
    const home = host(list);
    expect(reviewedHistory(home, 'g_demo')).toMatchObject([{ path: 'old/a.patch', sha256: hash }]);
    expect(reviewedHistory(home, 'g_other')).toEqual([]);
    expect(anyFileGrants(home)).toBe(false);
  });

  it('refuses a list that others can change, of another game or without a reason', () => {
    expect(() => reviewedHistory(host(list, 0o644), 'g_demo')).toThrow(HostGrantError);
    expect(() => reviewedHistory(host({ ...list, gameId: 'g_other' }), 'g_demo')).toThrow(HostGrantError);
    const files = [{ path: 'old/a.patch', sha256: hash }];
    expect(() => reviewedHistory(host({ ...list, files }), 'g_demo')).toThrow(HostGrantError);
  });
});
