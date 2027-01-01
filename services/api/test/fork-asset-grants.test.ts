import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { readProvenanceGrants } from '@ogm/asset-cards';
import type { CommitResult } from '@ogm/contracts';
import { expect, it, vi } from 'vitest';

import { offeredWorld } from './forks-offer-fixtures.js';
import { commitSha, foldSha, fork, world } from './forks-fixtures.js';

const grant = {
  game: 'castle-game',
  asset: 't3:castle-game/art/lantern',
  output_sha256: 'a'.repeat(64),
  record_digest: 'b'.repeat(64),
  operations: ['embed'],
  audience: 'private',
  evidence: 'rights-review:r1',
};

/** A host whose reviewer cleared one picture of the original, and what the commit service would find for the copy. */
async function grantedWorld(instanceAudience: 'public' | 'private', result: CommitResult) {
  const context = await world();
  const assetsRoot = mkdtempSync(join(tmpdir(), 'fork-grants-'));
  mkdirSync(join(assetsRoot, 'provenance-grants'));
  writeFileSync(
    join(assetsRoot, 'provenance-grants', 'castle-game.json'),
    JSON.stringify({ schema: 'ogm.asset-rights-grants/1', grants: [grant] }),
  );
  Object.assign(context.deps.config, { assetsRoot, instanceAudience });
  const found: unknown[] = [];
  context.runtime.commit = {
    execute: vi.fn(async () => {
      found.push(await readProvenanceGrants(assetsRoot, 'spooky-fork'));
      return result;
    }),
  };
  return { ...context, assetsRoot, found };
}

it('asks for the rights of the original by its folder and gives the copy its grants before the copy is checked', async () => {
  const context = await grantedWorld('private', { ok: true, sha: commitSha });
  expect((await fork(context.app, { visibility: 'private' })).status).toBe(201);
  expect(context.runtime.checkRights).toHaveBeenCalledWith(context.artifactPath, 'private', 'games/castle-game');
  const inherited = { ...grant, game: 'spooky-fork', evidence: `copy:castle-game.${foldSha.slice(0, 12)}` };
  expect(context.found).toEqual([[inherited]]);
  expect(await readProvenanceGrants(context.assetsRoot, 'spooky-fork')).toEqual([inherited]);
});

it('leaves no grants behind when the copy is refused', async () => {
  const verdict = { allowed: false, reasons: [{ code: 'denylist' as const, detail: 'fork refused' }] };
  const context = await grantedWorld('private', { ok: false, verdict });
  expect((await fork(context.app, { visibility: 'private' })).status).toBe(502);
  expect(context.found).toEqual([[expect.objectContaining({ game: 'spooky-fork' })]]);
  expect(await readProvenanceGrants(context.assetsRoot, 'spooky-fork')).toEqual([]);
});

it('gives a copy no grants on an instance that does not share its assets', async () => {
  const context = await grantedWorld('public', { ok: true, sha: commitSha });
  expect((await fork(context.app, { visibility: 'private' })).status).toBe(201);
  expect(context.found).toEqual([[]]);
});

it('asks for the rights of an offered build by the folder of the copy it was built from', async () => {
  const context = await offeredWorld();
  expect((await context.offer()).status).toBe(201);
  expect(context.runtime.checkRights).toHaveBeenLastCalledWith(
    expect.any(String),
    expect.any(String),
    expect.stringMatching(/^games\/(?!castle-game$)[a-z0-9-]+$/u),
  );
});
