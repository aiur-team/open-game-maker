import { createHash } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export const blobBytes = 'synthetic fixture bytes';
export const blobHash = createHash('sha256').update(blobBytes).digest('hex');

/** Public synthetic data models the host-owned input and independent grant. */
export function writeBlobFixture(source, blobs, home, granted) {
  mkdirSync(join(blobs, 'blobs/sha256'), { recursive: true });
  writeFileSync(join(blobs, 'blobs/sha256', blobHash), blobBytes);
  const rights = { uses: ['in-game'], audience: 'public', redistribution: 'free', attribution: null };
  const entry = {
    id: 't3:lantern/fixture',
    sha256: blobHash,
    path: 'audio/fixture.ogg',
    source: 'blob',
    license: 'CC0-1.0',
    rights,
    credit: {
      pack: 'fixture',
      title: 'Fixture',
      licenseSource: 'Synthetic',
      attribution: 'none required',
      source: { label: 'fixture' },
    },
    added: '2026-12-21',
  };
  writeFileSync(
    join(source, 'assets.lock.json'),
    JSON.stringify({ version: 1, family: 'any', pov: 'iso', assets: [entry] }),
  );
  if (!granted) return;
  const directory = join(home, '.config/ogm/blob-grants', createHash('sha256').update('example/lantern').digest('hex'));
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  writeFileSync(
    join(directory, 'g_lantern.json'),
    JSON.stringify({
      version: 1,
      gameId: 'g_lantern',
      slug: 'lantern',
      repo: 'example/lantern',
      blobs: [{ sha256: blobHash, license: entry.license, rights }],
    }),
    { mode: 0o600 },
  );
}
