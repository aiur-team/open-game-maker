import { cpSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { buildIndex, writeIndex } from '@ogm/asset-cards';
import { SLOT_MUSIC_PHASE, type DesignDoc } from '@ogm/contracts';
import { describe, expect, it, vi } from 'vitest';

import { ARCHIVE_LIMITS } from '../src/builds/untar.js';
import { asUser, makeApp } from './helpers.js';
import { designDoc, ids, insertBuild, publish, setup } from './release-fixtures.js';

const FIXTURE = fileURLToPath(new URL('../../../packages/asset-cards/test/fixtures/library', import.meta.url));
const LOOP = 't1:kenney-music-loops/loops/infinite-descent@1.1'; // 12 seconds long
const ESTIMATE = Math.round((12 * 171_000) / 8);
const MB = 1024 * 1024;

type Deps = ReturnType<typeof setup>['deps'];

/** The asset manifest of a build: picked songs by id with their bytes, and one song that ships with the game. */
function holds(deps: Deps, buildId: string, songs: Record<string, number>, shipped = 't1:own/theme@1') {
  const all = { ...songs, [shipped]: 9 * MB };
  const files = Object.fromEntries(
    Object.entries(all).map(([id, bytes]) => [
      `files/${id.replaceAll(/[^a-z0-9]+/gu, '-')}.mp3`,
      { bytes, decoders: [] },
    ]),
  );
  const assets = Object.fromEntries(
    Object.keys(all).map((id, at) => {
      const url = Object.keys(files)[at]!;
      const phase = id === shipped ? 'lazy:music' : SLOT_MUSIC_PHASE;
      return [id, { phase, file: { desktop: url, mobile: url }, license: { id: 'CC0-1.0', use: 'any' } }];
    }),
  );
  const directory = join(deps.config.gamesRoot, ids.game, buildId, 'assets');
  mkdirSync(directory, { recursive: true });
  writeFileSync(
    join(directory, 'manifest.json'),
    JSON.stringify({ version: 1, tiers: ['desktop', 'mobile'], files, assets }),
  );
}

async function game(doc: DesignDoc = designDoc(), assetsRoot?: string) {
  const { deps, source } = setup();
  const log = vi.fn();
  Object.assign(deps, { log });
  if (assetsRoot) Object.assign(deps.config, { assetsRoot });
  insertBuild(deps, source);
  source.set(ids.game, ids.build, doc);
  const { app } = await makeApp(deps);
  const music = async (build: string = ids.build) => {
    const path = `/api/v1/games/${ids.game}/publish-preview?buildId=${build}`;
    const response = await app.request(path, { headers: asUser(ids.user) });
    expect(response.status).toBe(200);
    return ((await response.json()) as { music?: unknown }).music;
  };
  return { deps, source, app, log, music };
}

describe('the size of picked music in the publish step', () => {
  it('adds up the songs in the build, each file once, and leaves out what the game ships itself', async () => {
    const { deps, music } = await game();
    expect(await music()).toBeUndefined();
    holds(deps, ids.build, { 't1:pack/one@1': 5 * MB, 't1:pack/two@1': 3 * MB });
    const limit = ARCHIVE_LIMITS.compressedBytes;
    expect(await music()).toEqual({ added: 8 * MB, total: 8 * MB, limit, estimated: false });
  });

  it('counts only the songs the live release lacks as added', async () => {
    const { deps, source, app, music } = await game();
    holds(deps, ids.build, { 't1:pack/one@1': 5 * MB });
    expect((await publish(app)).status).toBe(201);
    expect(await music()).toBeUndefined();
    insertBuild(deps, source, { id: ids.build2 });
    holds(deps, ids.build2, { 't1:pack/one@1': 5 * MB, 't1:pack/two@1': 3 * MB });
    expect(await music(ids.build2)).toMatchObject({ added: 3 * MB, total: 8 * MB });
  });

  it('estimates a song that was picked after the build, once, from its length', async () => {
    const root = mkdtempSync(join(tmpdir(), 'music-added-'));
    cpSync(FIXTURE, root, { recursive: true });
    await writeIndex(root, await buildIndex(root));
    const doc = { ...designDoc(), globals: { 'music.pool': [{ id: LOOP }], 'music.boss': { id: LOOP } } };
    const { deps, music } = await game(doc, root);
    expect(await music()).toMatchObject({ added: ESTIMATE, total: ESTIMATE, estimated: true });
    holds(deps, ids.build, { [LOOP]: 2 * MB });
    expect(await music()).toMatchObject({ added: 2 * MB, estimated: false });
  });

  it('leaves the size out, and still previews the release, when it cannot be read', async () => {
    const { log, music } = await game({ ...designDoc(), globals: { 'music.boss': { id: LOOP } } });
    expect(await music()).toBeUndefined();
    expect(log).toHaveBeenCalledWith(expect.objectContaining({ event: 'release.music_size_unavailable' }));
  });
});
