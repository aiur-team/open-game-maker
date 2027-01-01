import { mkdirSync, mkdtempSync, readdirSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { expect, it } from 'vitest';

import { inheritProvenanceGrants, readProvenanceGrants } from '../src/provenance-grants.js';

const grant = {
  game: 'blobs',
  asset: 't3:blobs/art/token',
  output_sha256: 'a'.repeat(64),
  record_digest: 'b'.repeat(64),
  operations: ['embed'],
  audience: 'private',
  evidence: 'rights-review:r1',
};

function host(): { root: string; file: string } {
  const root = mkdtempSync(join(tmpdir(), 'provenance-grants-'));
  mkdirSync(join(root, 'provenance-grants'));
  return { root, file: join(root, 'provenance-grants', 'blobs.json') };
}

it('reads a game grants file and treats a missing one as no grants', async () => {
  const { root, file } = host();
  expect(await readProvenanceGrants(root, 'blobs')).toEqual([]);
  writeFileSync(file, JSON.stringify({ schema: 'ogm.asset-rights-grants/1', grants: [grant] }));
  expect(await readProvenanceGrants(root, 'blobs')).toEqual([grant]);
});

it('refuses a symlinked, oversized or malformed grants file rather than trusting it', async () => {
  const { root, file } = host();
  const elsewhere = join(root, 'elsewhere.json');
  writeFileSync(elsewhere, JSON.stringify({ schema: 'ogm.asset-rights-grants/1', grants: [grant] }));
  symlinkSync(elsewhere, file);
  await expect(readProvenanceGrants(root, 'blobs')).rejects.toThrow('must be a regular file');

  const big = host();
  writeFileSync(big.file, ' '.repeat(1024 * 1024 + 1));
  await expect(readProvenanceGrants(big.root, 'blobs')).rejects.toThrow('at most 1 MiB');

  const loose = host();
  writeFileSync(loose.file, JSON.stringify({ schema: 'ogm.asset-rights-grants/1', grants: [{ ...grant, extra: 1 }] }));
  await expect(readProvenanceGrants(loose.root, 'blobs')).rejects.toThrow();
  await expect(readProvenanceGrants(loose.root, '../blobs')).rejects.toThrow('invalid game id');
});

it("gives a copy its original's grants as they are now, and nothing that lay under its name", async () => {
  const { root } = host();
  const save = (game: string, grants: object[]) =>
    writeFileSync(
      join(root, 'provenance-grants', `${game}.json`),
      JSON.stringify({ schema: 'ogm.asset-rights-grants/1', grants }),
    );
  const original = { ...grant, game: 'lantern' };
  save('lantern', [original, { ...grant, game: 'other', asset: 't3:other/art/map' }]);
  save('lantern-copy', [{ ...grant, game: 'lantern-copy', audience: 'public' }]);

  const remove = await inheritProvenanceGrants(root, { from: 'lantern', to: 'lantern-copy', sha: 'c'.repeat(40) });
  expect(await readProvenanceGrants(root, 'lantern-copy')).toEqual([
    { ...original, game: 'lantern-copy', evidence: `copy:lantern.${'c'.repeat(12)}` },
  ]);
  expect(readdirSync(join(root, 'provenance-grants')).filter((name) => name.includes('.replaced-'))).toHaveLength(1);

  await remove();
  expect(await readProvenanceGrants(root, 'lantern-copy')).toEqual([]);
  await inheritProvenanceGrants(root, { from: 'plain', to: 'plain-copy', sha: 'c'.repeat(40) });
  expect(await readProvenanceGrants(root, 'plain-copy')).toEqual([]);
});
