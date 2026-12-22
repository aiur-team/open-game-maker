import { mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { resolveFile } from '../src/layout.js';

it('does not serve reserved release metadata, compressed copies, or symlink aliases', async () => {
  const build = await mkdtemp(join(tmpdir(), 'ogm-release-metadata-host-'));
  try {
    await writeFile(join(build, '.ogm-release-notes.json'), '{"internal":true}');
    await writeFile(join(build, '.ogm-release-notes.json.br'), 'compressed');
    await symlink(join(build, '.ogm-release-notes.json'), join(build, 'alias.json'));
    for (const path of [
      '.ogm-release-notes.json',
      '%2eogm-release-notes.json',
      '.ogm-release-notes.json.br',
      'alias.json',
    ])
      await expect(resolveFile(build, path)).resolves.toBeNull();
  } finally {
    await rm(build, { recursive: true, force: true });
  }
});
