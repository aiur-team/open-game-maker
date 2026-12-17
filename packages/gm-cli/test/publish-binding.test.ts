import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import type { GmContext } from '../src/command.js';
import { command } from '../src/commands/publish/index.js';
import { checkPublishBinding } from '../src/publish-binding.js';

it('rejects an expected binding in non-publishing modes', async () => {
  for (const mode of ['check', 'dry-run'])
    await expect(
      command.run({} as GmContext, ['fixture'], { [mode]: true, 'expected-binding': 'encoded' }),
    ).rejects.toThrow('--expected-binding requires a publish');
});

it('binds a standalone publish to the verified game, repository, checkout and daemon', () => {
  const checkout = mkdtempSync(join(tmpdir(), 'publish-binding-'));
  try {
    const binding = {
      gameId: 'g_fixture',
      slug: 'fixture',
      repo: 'example/fixture',
      repoVisibility: 'private',
      repoPath: '',
      checkout,
      daemonPort: 443,
    };
    const encoded = Buffer.from(JSON.stringify(binding)).toString('base64url');
    const facts = {
      gameId: binding.gameId,
      publishBindingVersion: 1,
      slug: binding.slug,
      repo: { owner: 'example', name: 'fixture' },
      repoPath: '',
      checkout,
      daemonPort: 443,
      repoVisibility: 'private',
    };
    expect(checkPublishBinding(encoded, facts, checkout, 'git@github.com:example/fixture.git')).toEqual(binding);
    expect(() =>
      checkPublishBinding(
        encoded,
        { ...facts, publishBindingVersion: null },
        checkout,
        'git@github.com:example/fixture.git',
      ),
    ).toThrow();
    expect(() =>
      checkPublishBinding(encoded, { ...facts, daemonPort: 4211 }, checkout, 'git@github.com:example/fixture.git'),
    ).toThrow();
    expect(() =>
      checkPublishBinding(
        encoded,
        { ...facts, repoVisibility: 'public' },
        checkout,
        'git@github.com:example/fixture.git',
      ),
    ).toThrow();
    expect(() => checkPublishBinding(encoded, facts, checkout, 'git@github.com:other/fixture.git')).toThrow();
  } finally {
    rmSync(checkout, { recursive: true, force: true });
  }
});
