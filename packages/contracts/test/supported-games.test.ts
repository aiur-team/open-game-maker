import { describe, expect, it } from 'vitest';

import { SupportedGamesCatalog } from '../src/supported-games.js';
import { SupportedGamesCatalog as BrowserCatalog } from '../src/browser.js';

const commit = 'a'.repeat(40);
const release = {
  version: '1.0.0',
  upstream: { repository: 'https://example.test/upstream/game', revision: commit, version: 'v1' },
  licenses: [{ name: 'MIT', scope: 'Game source and assets' }],
  recipe: {
    repository: 'https://example.test/integrations/game',
    revision: 'b'.repeat(40),
    path: 'integration/recipe.json',
    sha256: 'c'.repeat(64),
    patches: ['integration/fix.patch'],
  },
  shims: [
    {
      package: '@gm/sdk',
      entry: '@gm/sdk/shim-mgba',
      version: '0.0.0-core.aaaaaaaaaaaa',
      coreRevision: commit,
    },
  ],
  compatibility: {
    devices: ['Desktop browser'],
    controls: ['Keyboard'],
    editor: 'Chat editing',
    saves: 'Battery saves',
    limitations: ['No touch testing'],
  },
  verification: { date: '2026-12-10', evidence: 'https://example.test/proofs/1' },
};
const game = {
  id: 'fixture-game',
  title: 'Fixture game',
  description: 'An original test fixture.',
  media: [{ kind: 'image', url: 'https://example.test/image.png', alt: 'Game view', credit: 'Author' }],
  releases: [release],
};
const catalog = () => structuredClone({ schemaVersion: 1, games: [game] });

describe('supported games catalog', () => {
  it('accepts an empty catalog and preserves a complete pinned release', () => {
    expect(SupportedGamesCatalog.parse({ schemaVersion: 1, games: [] }).games).toEqual([]);
    expect(SupportedGamesCatalog.parse(catalog()).games[0]).toEqual(game);
    expect(BrowserCatalog.parse(catalog()).games[0]).toEqual(game);
    const prerelease = catalog();
    prerelease.games[0]!.releases[0]!.shims[0]!.version = '0.0.0-alpha.1.core.aaaaaaaaaaaa';
    prerelease.games[0]!.releases[0]!.shims.push({
      ...prerelease.games[0]!.releases[0]!.shims[0]!,
      entry: '@gm/sdk/shim-mgba/stage',
    });
    expect(SupportedGamesCatalog.safeParse(prerelease).success).toBe(true);
  });

  it('rejects unpinned or inconsistent source, recipe, and shim releases', () => {
    const movingSource = catalog();
    movingSource.games[0]!.releases[0]!.upstream.revision = 'main';
    const movingRecipe = catalog();
    movingRecipe.games[0]!.releases[0]!.recipe.revision = 'latest';
    const wrongShim = catalog();
    wrongShim.games[0]!.releases[0]!.shims[0]!.version = '0.0.0-core.bbbbbbbbbbbb';
    const unsafeRecipe = catalog();
    unsafeRecipe.games[0]!.releases[0]!.recipe.path = '../secret';
    const noEvidence = catalog();
    noEvidence.games[0]!.releases[0]!.verification.evidence = '';
    const unsafeEntry = catalog();
    unsafeEntry.games[0]!.releases[0]!.shims[0]!.entry = '@gm/sdk/../other';
    const insecureUrl = catalog();
    insecureUrl.games[0]!.releases[0]!.upstream.repository = 'http://example.test/game';
    const credentialsUrl = catalog();
    credentialsUrl.games[0]!.media[0]!.url = 'https://user:password@example.test/image.png';
    const shortCore = catalog();
    shortCore.games[0]!.releases[0]!.shims[0]!.coreRevision = 'a'.repeat(12);
    for (const invalid of [
      movingSource,
      movingRecipe,
      wrongShim,
      unsafeRecipe,
      noEvidence,
      unsafeEntry,
      insecureUrl,
      credentialsUrl,
      shortCore,
    ]) {
      expect(SupportedGamesCatalog.safeParse(invalid).success).toBe(false);
    }
  });

  it('reports malformed shim revisions as validation failures', () => {
    const invalid = catalog();
    invalid.games[0]!.releases[0]!.shims[0]!.coreRevision = '['.repeat(40);
    expect(SupportedGamesCatalog.safeParse(invalid).success).toBe(false);
  });

  it.each([undefined, 'c'.repeat(63), 'x'.repeat(64)])('rejects an invalid recipe digest %s', (sha256) => {
    const input = catalog();
    const selected = input.games[0]!.releases[0]!;
    const parsed = SupportedGamesCatalog.safeParse({
      ...input,
      games: [{ ...input.games[0]!, releases: [{ ...selected, recipe: { ...selected.recipe, sha256 } }] }],
    });
    expect(parsed.error?.issues).toEqual(
      expect.arrayContaining([expect.objectContaining({ path: ['games', 0, 'releases', 0, 'recipe', 'sha256'] })]),
    );
  });

  it.each(['0.0.0-..core.aaaaaaaaaaaa', '0.0.0-01.core.aaaaaaaaaaaa'])(
    'rejects invalid semantic version %s',
    (value) => {
      const invalid = catalog();
      invalid.games[0]!.releases[0]!.shims[0]!.version = value;
      expect(SupportedGamesCatalog.safeParse(invalid).success).toBe(false);
    },
  );

  it.each(['1.0.0+release-core.aaaaaaaaaaaa', '1.0.0-foo-core.aaaaaaaaaaaa'])(
    'rejects a version without a core-release prerelease identifier: %s',
    (value) => {
      const invalid = catalog();
      invalid.games[0]!.releases[0]!.shims[0]!.version = value;
      expect(SupportedGamesCatalog.safeParse(invalid).success).toBe(false);
    },
  );

  it('rejects conflicting pins for two entries of one shim package', () => {
    const invalid = catalog();
    invalid.games[0]!.releases[0]!.shims.push({
      package: '@gm/sdk',
      entry: '@gm/sdk/shim-mgba/stage',
      version: '1.0.0-core.aaaaaaaaaaaa',
      coreRevision: commit,
    });
    expect(SupportedGamesCatalog.safeParse(invalid).success).toBe(false);
  });

  it('requires all shim packages in a release to use the same core pin', () => {
    const invalid = catalog();
    invalid.games[0]!.releases[0]!.shims.push({
      package: '@gm/other',
      entry: '@gm/other/shim',
      version: '0.0.0-core.bbbbbbbbbbbb',
      coreRevision: 'b'.repeat(40),
    });
    expect(SupportedGamesCatalog.safeParse(invalid).success).toBe(false);
    invalid.games[0]!.releases[0]!.shims[1]!.coreRevision = commit;
    invalid.games[0]!.releases[0]!.shims[1]!.version = '0.0.0-core.aaaaaaaaaaaa';
    expect(SupportedGamesCatalog.safeParse(invalid).success).toBe(true);
  });

  it('rejects missing support details and ambiguous game or release identifiers', () => {
    const noMedia = catalog();
    noMedia.games[0]!.media = [];
    const noReleases = catalog();
    noReleases.games[0]!.releases = [];
    const duplicateGame = catalog();
    duplicateGame.games.push(structuredClone(game));
    const duplicateRelease = catalog();
    duplicateRelease.games[0]!.releases.push(structuredClone(release));
    for (const invalid of [noMedia, noReleases, duplicateGame, duplicateRelease]) {
      expect(SupportedGamesCatalog.safeParse(invalid).success).toBe(false);
    }
  });
});
