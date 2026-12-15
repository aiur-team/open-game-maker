import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { takeReleaseNotes } from '../src/builds/release-notes.js';

it('validates and consumes internal changelog metadata before serving a build', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'ogm-release-metadata-'));
  const build = join(dir, 'build');
  await mkdir(build);
  const path = join(build, '.ogm-release-notes.json');
  await writeFile(
    path,
    JSON.stringify({
      baseReleaseId: null,
      baseSha: null,
      entries: [{ kind: 'add', impact: 'minor', text: 'Added a forest' }],
    }),
  );
  expect(await takeReleaseNotes(build, dir)).toEqual({
    baseReleaseId: null,
    baseSha: null,
    entries: [{ kind: 'add', impact: 'minor', text: 'Added a forest' }],
  });
  await expect(readFile(path)).rejects.toMatchObject({ code: 'ENOENT' });
  expect(await takeReleaseNotes(build, dir)).toMatchObject({ entries: [{ text: 'Added a forest' }] });
  await import('node:fs/promises').then(({ rm }) => rm(join(dir, 'release-notes.json')));
  await writeFile(
    path,
    JSON.stringify({
      baseReleaseId: null,
      baseSha: null,
      entries: [{ kind: 'fix', text: 'Fixed a gate', secret: 'private' }],
    }),
  );
  await expect(takeReleaseNotes(build, dir)).rejects.toThrow('release_notes_invalid');
  await writeFile(path, JSON.stringify({ baseReleaseId: null, baseSha: 'not-a-sha', entries: [] }));
  await expect(takeReleaseNotes(build, dir)).rejects.toThrow('release_notes_invalid');
});
