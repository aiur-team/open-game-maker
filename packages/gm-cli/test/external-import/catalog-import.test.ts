import { createHash } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { gm, tempDir } from '../helpers.js';

const { forkImport } = vi.hoisted(() => ({ forkImport: vi.fn() }));
vi.mock('../../src/external-import/import.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../src/external-import/import.js')>()),
  forkImport,
}));

const revision = 'a'.repeat(40);
const recipe = {
  version: 1,
  upstream: { repository: 'example-kit/original', revision },
  engine: { name: 'Fixture engine', version: '1.0.0', toolchain: 'Node' },
  adapter: {
    name: 'fixture-adapter',
    version: '1.0.0',
    revision,
    evidence: { path: 'adapter.lock', sha256: 'a'.repeat(64) },
  },
  licenses: [{ path: 'LICENSE', sha256: 'a'.repeat(64), description: 'Fixture source license' }],
  capabilities: [{ name: 'pause', status: 'verified', evidence: 'Fixture evidence' }],
  build: {
    install: [{ command: 'pnpm', args: ['install', '--frozen-lockfile'] }],
    build: [{ command: 'pnpm', args: ['build'] }],
    artifact: 'dist',
  },
};

function fixture() {
  const cwd = tempDir('gm-catalog-import-');
  const bytes = JSON.stringify(recipe);
  writeFileSync(join(cwd, 'recipe.json'), bytes);
  const release = {
    version: '1.0.0',
    upstream: { repository: 'https://github.com/Example-Kit/Original.git', revision, version: 'v1' },
    licenses: [{ name: 'MIT', scope: 'Fixture source' }],
    recipe: {
      repository: 'https://github.com/example/recipe',
      revision,
      path: 'recipe.json',
      sha256: createHash('sha256').update(bytes).digest('hex'),
      patches: [],
    },
    shims: [
      { package: '@gm/sdk', entry: '@gm/sdk/shim-mgba', version: '0.0.0-core.aaaaaaaaaaaa', coreRevision: revision },
    ],
    compatibility: { devices: ['Desktop'], controls: ['Keyboard'], editor: 'Chat', saves: 'Local', limitations: [] },
    verification: { date: '2026-12-12', evidence: 'https://example.test/proof' },
  };
  const catalog = {
    schemaVersion: 1,
    games: [
      {
        id: 'fixture',
        title: 'Fixture',
        description: 'An original test fixture.',
        media: [{ kind: 'image', url: 'https://example.test/fixture.png', alt: 'Fixture view', credit: 'Author' }],
        releases: [{ ...release, version: '2.0.0', recipe: { ...release.recipe, sha256: 'b'.repeat(64) } }, release],
      },
    ],
  };
  const save = () => writeFileSync(join(cwd, 'catalog.json'), JSON.stringify(catalog));
  save();
  const importGame = (...flags: string[]) =>
    gm(['games', 'import', '--recipe', 'recipe.json', '--owner', 'maker', '--checkout', 'fork', '--json', ...flags], {
      cwd,
    });
  return { cwd, release, save, importGame };
}

const selection = ['--catalog', 'catalog.json', '--entry', 'fixture', '--release', '1.0.0'];

describe('importing a supported-game release', () => {
  beforeEach(() => {
    forkImport.mockReset().mockResolvedValue({ status: 'forked' });
  });

  it('passes the exact selected recipe to the existing importer', async () => {
    const f = fixture();
    expect(await f.importGame(...selection)).toEqual({ code: 0, out: ['{"status":"forked"}'], err: [] });
    expect(forkImport).toHaveBeenCalledOnce();
    expect(forkImport).toHaveBeenCalledWith(recipe, 'maker', join(f.cwd, 'fork'), expect.any(Object));
  });

  it('accepts an equivalent GitHub URL with the default HTTPS port', async () => {
    const f = fixture();
    f.release.upstream.repository = 'https://github.com:443/example-kit/original/';
    f.save();
    expect((await f.importGame(...selection)).code).toBe(0);
    expect(forkImport).toHaveBeenCalledOnce();
  });

  it('rejects changed recipe bytes before requesting a fork, even for equivalent JSON', async () => {
    const f = fixture();
    writeFileSync(join(f.cwd, 'recipe.json'), `${JSON.stringify(recipe)}\n`);
    const result = await f.importGame(...selection);
    expect(result).toMatchObject({ code: 1, err: [expect.stringContaining('recipe SHA-256')] });
    expect(forkImport).not.toHaveBeenCalled();
  });

  it.each([
    { repository: 'https://github.com/example/other' },
    { repository: 'https://github.com/example-Kit/original' },
    { revision: 'b'.repeat(40) },
  ])('rejects a catalog upstream mismatch %j even when the recipe digest agrees', async (upstream) => {
    const f = fixture();
    Object.assign(f.release.upstream, upstream);
    f.save();
    const result = await f.importGame(...selection);
    expect(result).toMatchObject({ code: 1, err: [expect.stringContaining('recipe upstream')] });
    expect(forkImport).not.toHaveBeenCalled();
  });

  it.each([
    [['--catalog', 'catalog.json'], 'are required together'],
    [['--catalog', 'catalog.json', '--entry', 'missing', '--release', '1.0.0'], 'unknown supported game'],
    [['--catalog', 'catalog.json', '--entry', 'fixture', '--release', '3.0.0'], 'unknown supported release'],
  ] as const)('refuses incomplete or unknown selections %j before requesting a fork', async (flags, message) => {
    const result = await fixture().importGame(...flags);
    expect(result).toMatchObject({ code: 2, err: [expect.stringContaining(message)] });
    expect(forkImport).not.toHaveBeenCalled();
  });

  it('still accepts a reviewed local recipe without a catalog selection', async () => {
    const f = fixture();
    expect((await f.importGame()).code).toBe(0);
    expect(forkImport).toHaveBeenCalledWith(recipe, 'maker', join(f.cwd, 'fork'), expect.any(Object));
  });
});
