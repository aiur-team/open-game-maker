import { createHash } from 'node:crypto';
import { cpSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { provenanceRecordDigest } from '@ogm/asset-cards';
import type { AssetProvenanceReceipt } from '@ogm/contracts';
import { expect, it } from 'vitest';

import { readCheckedPublishInventory } from '../src/publish-inventory.js';
import { assetCheckProvenance } from '../src/provenance-refusals.js';
import { gm, library, tempDir } from './helpers.js';

const bytes = 'agent-made token';
const sha256 = createHash('sha256').update(bytes).digest('hex');
const receipt: AssetProvenanceReceipt = {
  schema: 'ogm.asset-provenance/1',
  kind: 'generated',
  producer: { type: 'skill', name: 'gm-image-mock' },
  ai_generated: true,
  prompt: { status: 'unavailable' },
  output: { kind: 'ui', path: 'art/token.png', sha256 },
  inputs: [],
  lineage: 'complete',
};
const digest = provenanceRecordDigest(receipt);

/** A game folder `token-game` holding one registered original, and a host library with optional grants. */
function provenanceGame(grants: Array<Record<string, unknown>> = []) {
  const game = join(tempDir('provenance-'), 'token-game');
  mkdirSync(join(game, 'art'), { recursive: true });
  writeFileSync(join(game, 'art', 'token.png'), bytes);
  const entry = {
    id: 't3:token-game/art/token',
    path: 'art/token.png',
    sha256,
    source: 'vendored',
    license: 'MIT',
    rights: { uses: ['in-game', 'placeholder'], audience: 'private', redistribution: 'free', attribution: null },
    credit: {
      pack: 'token-game:made:MIT',
      title: 'Made for this game',
      licenseSource: 'created for this game',
      attribution: 'none required',
      source: { label: 'agent-made' },
    },
    added: '2026-12-19',
    provenance: { receipt, digest, license_source: 'default', status: 'asserted' },
  };
  writeFileSync(
    join(game, 'assets.lock.json'),
    JSON.stringify({ version: 1, family: 'any', pov: 'side', assets: [entry] }),
  );
  const root = library();
  mkdirSync(join(root, 'provenance-grants'));
  writeFileSync(
    join(root, 'provenance-grants', 'token-game.json'),
    JSON.stringify({ schema: 'ogm.asset-rights-grants/1', grants }),
  );
  return { game, root, entry };
}

const grant = (over: Record<string, unknown> = {}) => ({
  game: 'token-game',
  asset: 't3:token-game/art/token',
  output_sha256: sha256,
  record_digest: digest,
  operations: ['embed'],
  audience: 'private',
  evidence: 'rights-review:r1',
  ...over,
});

async function check(game: string, root: string, args: string[] = []) {
  return gm(['check', 'assets', '--repo-visibility', 'private', ...args], {
    cwd: game,
    env: { OGM_ASSETS_ROOT: root },
  });
}

it('refuses an ungranted agent-made asset with its path, the failure and the recovery step', async () => {
  const { game, root } = provenanceGame();
  const result = await check(game, root);
  expect(result.code).toBe(1);
  expect(result.err).toEqual([
    't3:token-game/art/token  provenance  no rights grant covers t3:token-game/art/token. Try: re-register with gm assets register <path> --receipt <receipt.json>, then ask an instance rights reviewer to grant embed to a private audience in <assets-root>/provenance-grants/token-game.json',
  ]);
  const json = await check(game, root, ['--json']);
  expect(JSON.parse(json.out[0]!).reasons).toContainEqual(
    expect.objectContaining({ code: 'rights', path: 'art/token.png' }),
  );
});

it('passes a granted original MIT file and requires a new grant for an export', async () => {
  const { game, root } = provenanceGame([grant()]);
  const passed = await check(game, root);
  expect(passed.code, passed.err.join('\n')).toBe(0);
  const exported = await check(game, root, ['--export', 'shareable']);
  expect(exported.code).toBe(1);
  expect(exported.err.join('\n')).toContain('the rights grant does not cover export');
});

it('reports the exact diagnostic for a record whose digest does not match its receipt', async () => {
  const { game, root, entry } = provenanceGame([grant()]);
  const forged = { ...entry, provenance: { ...entry.provenance, digest: '0'.repeat(64) } };
  writeFileSync(
    join(game, 'assets.lock.json'),
    JSON.stringify({ version: 1, family: 'any', pov: 'side', assets: [forged] }),
  );
  const result = await check(game, root);
  expect(result.code).toBe(1);
  expect(result.err[0]).toBe(
    `t3:token-game/art/token  provenance  provenance record digest ${'0'.repeat(64)} does not match its receipt (${digest}). Try: re-register with gm assets register <path> --receipt <receipt.json>, then ask an instance rights reviewer to grant embed to a private audience in <assets-root>/provenance-grants/token-game.json`,
  );
});

it('lets gm build assets skip the check so a draft builds while its record awaits a grant', async () => {
  const { game, root } = provenanceGame();
  const lock = JSON.parse(readFileSync(join(game, 'assets.lock.json'), 'utf8'));
  const ctx = { cwd: game, assetsRoot: root };
  expect(await assetCheckProvenance(ctx, lock, 'private', undefined, true)).toEqual([]);
  expect((await assetCheckProvenance(ctx, lock, 'private', undefined, false)).map(({ rule }) => rule)).toEqual([
    'provenance',
  ]);
});

it('refuses real publish staging without a grant for the staged game folder', async () => {
  const { game, root } = provenanceGame([grant()]);
  await expect(readCheckedPublishInventory(game, root, 'private', game)).resolves.toMatchObject({
    gameAssetIds: ['t3:token-game/art/token'],
  });
  await expect(readCheckedPublishInventory(game, root, 'public', game)).rejects.toThrow(
    'art/token.png: t3:token-game/art/token the rights grant covers a private audience, not public',
  );
  // A snapshot staged under another folder name cannot borrow this game's grant.
  const elsewhere = join(tempDir('provenance-snapshot-'), 'other-game');
  cpSync(game, elsewhere, { recursive: true });
  await expect(readCheckedPublishInventory(elsewhere, root, 'private', elsewhere)).rejects.toThrow(
    'no rights grant covers',
  );
});

it('applies grants to a built release only for the game its caller names', async () => {
  const { game, root } = provenanceGame([grant()]);
  // The games host stores every release under its build ID, never the game's folder name (#3177).
  const build = join(tempDir('provenance-release-'), 'build_01MADNQDQV0R4SVP159Q1XZTM0');
  mkdirSync(join(build, 'a'), { recursive: true });
  cpSync(join(game, 'assets.lock.json'), join(build, 'assets.lock.json'));

  const named = await check(build, root, ['--publish', '--artifact', '--game', 'token-game']);
  expect(named.code, named.err.join('\n')).toBe(0);
  const unnamed = await check(build, root, ['--publish', '--artifact']);
  expect(unnamed.code).toBe(1);
  expect(unnamed.err.join('\n')).toContain('the game is unknown, so no rights grant can apply');
});

it('refuses a built release whose only grant was issued for a different game', async () => {
  const { game, root } = provenanceGame([grant()]);
  // The other game's own file holds the same grant, still naming token-game.
  cpSync(join(root, 'provenance-grants', 'token-game.json'), join(root, 'provenance-grants', 'other-game.json'));
  const build = join(tempDir('provenance-release-'), 'build_01MADNQDQV0R4SVP159Q1XZTM0');
  mkdirSync(join(build, 'a'), { recursive: true });
  cpSync(join(game, 'assets.lock.json'), join(build, 'assets.lock.json'));

  const borrowed = await check(build, root, ['--publish', '--artifact', '--game', 'other-game']);
  expect(borrowed.code).toBe(1);
  expect(borrowed.err.join('\n')).toContain('the rights grant was issued for another game');
  const source = await check(game, root, ['--game', 'token-game']);
  expect(source.code).toBe(2);
  expect(source.err.join('\n')).toContain('--game needs --artifact');
});
