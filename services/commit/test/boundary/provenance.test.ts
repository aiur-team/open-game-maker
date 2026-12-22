import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { provenanceRecordDigest } from '@ogm/asset-cards';
import type { AssetProvenanceReceipt, AssetsLock, LockEntry } from '@ogm/contracts';
import { expect, it } from 'vitest';

import { evaluateRules } from '../../src/boundary/evaluate.js';
import { withProvenanceEvidence } from '../../src/boundary/provenance-input.js';
import { provenanceRule } from '../../src/boundary/rules/provenance.js';
import type { BoundaryInput } from '../../src/boundary/types.js';

const bytes = createHash('sha256').update('token').digest('hex');
const receipt: AssetProvenanceReceipt = {
  schema: 'ogm.asset-provenance/1',
  kind: 'generated',
  producer: { type: 'skill', name: 'gm-image-mock' },
  ai_generated: true,
  prompt: { status: 'unavailable' },
  output: { kind: 'ui', path: 'art/token.png', sha256: bytes },
  inputs: [],
  lineage: 'complete',
};
const digest = provenanceRecordDigest(receipt);
const token: LockEntry = {
  id: 't3:blobs/art/token',
  path: 'art/token.png',
  sha256: bytes,
  source: 'vendored',
  license: 'MIT',
  rights: { uses: ['in-game', 'placeholder'], audience: 'private', redistribution: 'free', attribution: null },
  added: '2026-12-19',
  provenance: { receipt, digest, license_source: 'default', status: 'asserted' },
};
const lock = (entry: LockEntry): AssetsLock => ({ version: 1, family: 'pixel-art', pov: 'side', assets: [entry] });

function host(grants: Array<Record<string, unknown>>, game = 'blobs'): string {
  const root = mkdtempSync(join(tmpdir(), 'provenance-host-'));
  mkdirSync(join(root, 'provenance-grants'));
  writeFileSync(
    join(root, 'provenance-grants', `${game}.json`),
    JSON.stringify({ schema: 'ogm.asset-rights-grants/1', grants }),
  );
  return root;
}
const grant = (over: Record<string, unknown> = {}) => ({
  game: 'blobs',
  asset: token.id,
  output_sha256: bytes,
  record_digest: digest,
  operations: ['embed'],
  audience: 'private',
  evidence: 'rights-review:r1',
  ...over,
});

async function verdict(root: string | null, over: Partial<BoundaryInput> = {}, entry = token) {
  const input: BoundaryInput = {
    mode: 'tree',
    actor: 'agent',
    visibility: 'private',
    draft: false,
    files: [],
    lockfile: lock(entry),
    blocklist: new Set(),
    profileNames: [],
    gamePath: 'games/blobs',
    reportAllFindings: true,
    ...over,
  };
  return evaluateRules(await withProvenanceEvidence(input, root), [provenanceRule]).reasons.map(
    ({ detail }) => detail.split('. Try: ')[0],
  );
}

it('clears an agent-made asset only with a host grant for this game folder, bytes, record and audience', async () => {
  expect(await verdict(host([grant()]))).toEqual([]);
  expect(await verdict(host([grant({ game: 'restorebound' })]))).toEqual([
    `${token.id}: the rights grant was issued for another game`,
  ]);
  // A grant file kept for another game is never read for this one.
  expect(await verdict(host([grant()], 'restorebound'))).toEqual([`${token.id}: no rights grant covers ${token.id}`]);
  expect(await verdict(host([grant()]), { visibility: 'public' })).toEqual([
    `${token.id}: the rights grant covers a private audience, not public`,
  ]);
});

it('fails closed without the host library or a game folder to bind grants to', async () => {
  expect(await verdict(null)).toEqual([`${token.id}: rights grants are unavailable on this host`]);
  expect(await verdict(host([grant()]), { gamePath: '' })).toEqual([
    `${token.id}: the game is unknown, so no rights grant can apply`,
  ]);
});

it('lets a draft change carry a placeholder-only record while its evidence is gathered', async () => {
  const placeholder = { ...token, rights: { ...token.rights, uses: ['placeholder' as const] } };
  expect(await verdict(null, { mode: 'diff', draft: true }, placeholder)).toEqual([]);
  expect(await verdict(null, { mode: 'diff', draft: false }, placeholder)).toEqual([
    `${token.id}: rights grants are unavailable on this host`,
  ]);
});
