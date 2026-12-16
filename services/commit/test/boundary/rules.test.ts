import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';

import type { AssetsLock, LockEntry } from '@ogm/contracts';

import { evaluateDiff, evaluateTree, type BoundaryFile, type BoundaryInput } from '../../src/boundary/index.js';

const cleanSha = '0'.repeat(64);

function lock(entries: LockEntry[] = []): AssetsLock {
  return { version: 1, family: 'any', pov: 'iso', assets: entries };
}

function file(path: string, overrides: Partial<BoundaryFile> = {}): BoundaryFile {
  return {
    path,
    status: 'added',
    bytes: 1,
    sha256: cleanSha,
    binary: false,
    content: 'ok\n',
    ...overrides,
  };
}

function input(overrides: Partial<Omit<BoundaryInput, 'mode'>> = {}): Omit<BoundaryInput, 'mode'> {
  return {
    actor: 'agent',
    blocklist: new Set(),
    draft: true,
    files: [],
    lockfile: lock(),
    profileNames: [],
    visibility: 'private',
    ...overrides,
  };
}

function codes(verdict: ReturnType<typeof evaluateDiff>): string[] {
  return verdict.reasons.map(({ code }) => code);
}

describe('path rule', () => {
  it('denies workflow edits except platform refreshes', () => {
    const files = [file('.github/workflows/x.yml')];
    expect(codes(evaluateDiff(input({ files })))).toContain('path');
    expect(evaluateDiff(input({ actor: 'platform', files }))).toEqual({ allowed: true, reasons: [] });
  });

  it.each(['.gm/context.json', 'assets-local/source.glb', '.env.local', 'keys/site.pem', 'node_modules/x.js'])(
    'denies reserved path %s',
    (path) => expect(codes(evaluateDiff(input({ files: [file(path)] })))).toContain('path'),
  );

  it('denies traversal, escaping symlinks, emails, and profile names in file names', () => {
    const verdict = evaluateDiff(
      input({
        profileNames: ['Alice Example'],
        files: [
          file('assets/../../etc/passwd'),
          file('links/out', { mode: '120000', content: '../../outside' }),
          file('notes/alice@example.com.txt'),
          file('notes/Alice Example.txt'),
        ],
      }),
    );

    expect(verdict.reasons.filter(({ code }) => code === 'path')).toHaveLength(4);
  });
});

describe('size rule', () => {
  it('denies a file over 25 MiB and a diff over 200 MiB', () => {
    const overFile = file('assets/large.glb', { bytes: 25 * 1024 * 1024 + 1, binary: true, content: undefined });
    expect(codes(evaluateDiff(input({ files: [overFile] })))).toContain('size');

    const files = Array.from({ length: 9 }, (_, index) =>
      file(`assets/${index}.glb`, { bytes: 25 * 1024 * 1024, binary: true, content: undefined }),
    );
    expect(evaluateDiff(input({ files })).reasons).toContainEqual(
      expect.objectContaining({ code: 'size', detail: 'pull request adds more than 200 MiB' }),
    );
  });

  it('allows manifest binary formats and denies other binary files', () => {
    expect(
      evaluateDiff(input({ files: [file('assets/model.glb', { binary: true, content: undefined })] })),
    ).toMatchObject({
      allowed: false,
      reasons: [expect.objectContaining({ code: 'rights', path: 'assets/model.glb' })],
    });
    // Goblin Cellar's campfire effect: an Effekseer file the SDK loads; refusing it blocked every release (2026-11-29).
    expect(
      evaluateTree(input({ files: [file('source-assets/vfx/campfire.efk', { binary: true, content: undefined })] })),
    ).toEqual({ allowed: true, reasons: [] });
    expect(evaluateDiff(input({ files: [file('bin/game.exe', { binary: true, content: undefined })] }))).toMatchObject({
      allowed: false,
      reasons: [expect.objectContaining({ code: 'size', path: 'bin/game.exe' })],
    });
  });

  it('denies source maps only on public repositories', () => {
    const files = [file('dist/game.js.map')];
    expect(codes(evaluateDiff(input({ visibility: 'public', files })))).toContain('size');
    expect(evaluateDiff(input({ files }))).toEqual({ allowed: true, reasons: [] });
  });
});

describe('secret rule', () => {
  it('allows documented environment placeholders, paths and short settings through the release boundary', () => {
    const path = 'games/restorebound/docs/character-art-inventory.md';
    const content = [
      'OGM_BLOB_ROOT=<blob-store-root> node games/restorebound/scripts/character-lineup.mjs',
      'OGM_BLOB_ROOT=$BLOB_STORE_ROOT',
      'AIUR_WORKTREE=${WORKTREE_ROOT}',
      'GITHUB_TOKEN=...',
      'OGM_BLOB_ROOT=/var/lib/open-game-maker/approved-blob-store',
      'OGM_BLOB_ROOT=~/projects/open-game-maker/approved-blob-store',
      'OGM_BLOB_ROOT=relative/path/to/approved-blob-store/',
      'OGM_BLOB_ROOT="local files/blob store"',
      '# OGM_BLOB_ROOT=~/.local/share/ogm/blobs,',
      'NETLIFY_MODE=dev',
      'OGM_ENABLED=true',
      'OGM_WORKERS=1',
    ].join('\n');

    expect(evaluateTree(input({ files: [file(path, { content })] }))).toEqual({ allowed: true, reasons: [] });
  });

  it('still refuses synthetic credentials in environment assignments and near permitted examples', () => {
    const opaque = 'aB3dE5gH7jK9mN2pQ4rS6tV8xY0zQwLu1cD2eF3g';
    const github = `ghp_${'a'.repeat(36)}`;
    const lines = [
      `OGM_API_TOKEN=${opaque}`,
      `OGM_API_TOKEN=${'a'.repeat(40)}`,
      `GITHUB_TOKEN=${github}`,
      `OGM_BLOB_ROOT=/var/lib/${opaque}/builds`,
      `OGM_BLOB_ROOT=<blob-store-root> GITHUB_TOKEN=${github}`,
      `OGM_BLOB_ROOT=<blob-store-root> NETLIFY_AUTH_TOKEN=${'a'.repeat(40)}`,
    ];
    const path = 'docs/release.md';
    const verdict = evaluateTree(input({ files: [file(path, { content: lines.join('\n') })] }));

    expect(verdict.allowed).toBe(false);
    expect(verdict.reasons.filter(({ code }) => code === 'secret')).toEqual(
      lines.map((_, index) => ({ code: 'secret', path, detail: `token-like string at line ${index + 1}` })),
    );
  });

  it('allows complete asset IDs while detecting adjacent secrets and incomplete IDs', () => {
    const id = 't1:limezu-modern-interiors/file-8c9b6504b5f5fa04a131a79f@2026-10-30';
    const token = 'aB3dE5gH7jK9mN2pQ4rS6tV8xY0z+/=_';
    const verdict = (content: string) => codes(evaluateTree(input({ files: [file('assets.lock.json', { content })] })));
    expect(verdict(`"derived_from": "${id}"`)).not.toContain('secret');
    expect(verdict(`"derived_from": "${id}", "key": "${token}"`)).toContain('secret');
    expect(verdict(`"derived_from": "${id}", "key": "ghp_${'a'.repeat(36)}"`)).toContain('secret');
    expect(verdict('"derived_from": "limezu-modern-interiors/file-8c9b6504b5f5fa04a131a79f"')).toContain('secret');
    expect(verdict('"t99:x/aB3dE5gH7jK9mN2pQ4rS6tV8xY0zQwLu@v1"')).toContain('secret');
  });
  // Every decision inventory names review media by path (skills/gm-core/references/decision-inventory.md);
  // joined by `/`, a path is one long high-entropy token, which blocked RestoreBound's publish.
  it('judges file paths per segment, so review media paths pass but a token in or beside one does not', () => {
    const media = 'assets-local/review/restorebound/c15-webkit/mash-battle-iphone13-390x844.png';
    const token = 'aB3dE5gH7jK9mN2pQ4rS6tV8xY0zQwLu';
    const verdict = (content: string) =>
      codes(evaluateTree(input({ files: [file('docs/decisions.json', { content })] })));
    expect(verdict(`      "media": "${media}",`)).not.toContain('secret');
    expect(
      verdict('| c15 | games/restorebound/docs/review/c15-webkit/mash-battle-iphone13-390x844.png |'),
    ).not.toContain('secret');
    expect(
      verdict('Captured in games/restorebound/docs/review/c15-webkit/mash-battle-iphone13-390x844.png.'),
    ).not.toContain('secret');
    expect(verdict(`"media": "assets-local/review/restorebound/${token}/mash.png"`)).toContain('secret');
    expect(verdict(`"media": "games/restorebound/${token}.png"`)).toContain('secret');
    expect(verdict(`"media": "${media}", "key": "${token}"`)).toContain('secret');
    expect(verdict(`"media": "${media}?sig=${token}"`)).toContain('secret');
  });
  it('accepts scoped pnpm integrity hashes while still rejecting secrets', () => {
    const hash = createHash('sha512').update('package contents').digest('base64');
    const content = `  resolution: {integrity: sha512-${hash}}\n`;
    const allowed = input({
      files: [file('pnpm-lock.yaml', { content })],
      scopedRootLockfile: true,
      verifiedLockfileIntegrities: new Set([`sha512-${hash}`]),
    });
    expect(codes(evaluateDiff(allowed))).not.toContain('secret');
    expect(codes(evaluateDiff({ ...allowed, scopedRootLockfile: false }))).toContain('secret');
    expect(codes(evaluateDiff({ ...allowed, verifiedLockfileIntegrities: new Set() }))).toContain('secret');
    expect(
      codes(
        evaluateDiff({ ...allowed, files: [file('pnpm-lock.yaml', { content: `${content}ghp_${'a'.repeat(36)}\n` })] }),
      ),
    ).toContain('secret');
  });
  it('reports a token class and path without quoting the token', () => {
    const token = 'ghp_abcdefghijklmnopqrstuvwxyz123456';
    const verdict = evaluateDiff(input({ files: [file('README.md', { content: `token=${token}\n` })] }));
    const reason = verdict.reasons.find(({ code }) => code === 'secret');

    expect(reason).toMatchObject({ code: 'secret', path: 'README.md' });
    expect(reason?.detail).toContain('token-like string');
    expect(reason?.detail).not.toContain(token);
  });

  it('detects high entropy strings but ignores declared sha256 values', () => {
    const entropy = 'aB3dE5gH7jK9mN2pQ4rS6tV8xY0z+/=_';
    expect(
      codes(evaluateDiff(input({ files: [file('src/config.ts', { content: `const value = '${entropy}';\n` })] }))),
    ).toContain('secret');
    expect(
      evaluateDiff(input({ files: [file('assets.lock.json', { content: `{"sha256":"${'a'.repeat(64)}"}\n` })] })),
    ).toEqual({ allowed: true, reasons: [] });
  });

  it('ignores Game Maker build ids, which a design README names, but not a token of the same shape', () => {
    const readme = 'the live build (build_01M8K52F1XZSYPKHFKW1NP4GVJ, published 2026-11-29 06:49Z)\n';
    expect(evaluateTree(input({ files: [file('design/ui/README.md', { content: readme })] }))).toEqual({
      allowed: true,
      reasons: [],
    });
    expect(
      codes(
        evaluateTree(
          input({ files: [file('design/ui/README.md', { content: 'key aB3dE5gH7jK9mN2pQ4rS6tV8xY0zQwLu\n' })] }),
        ),
      ),
    ).toContain('secret');
  });
});

describe('pii rule', () => {
  it('only exempts verified public registry email in the scoped lockfile', () => {
    const content = 'deprecated: contact maintainer@example.org\n';
    const emailMatches = new Set([`1:${content.indexOf('maintainer@example.org')}:maintainer@example.org`]);
    const scoped = input({
      files: [file('pnpm-lock.yaml', { content })],
      scopedRootLockfile: true,
      publicLockfileEmailMatches: emailMatches,
    });
    expect(codes(evaluateDiff(scoped))).not.toContain('pii');
    expect(codes(evaluateDiff({ ...scoped, publicLockfileEmailMatches: new Set() }))).toContain('pii');
    expect(codes(evaluateDiff({ ...scoped, files: [file('games/a/readme.md', { content })] }))).toContain('pii');
    expect(
      codes(evaluateDiff({ ...scoped, files: [file('pnpm-lock.yaml', { content: `${content}private@example.net` })] })),
    ).toContain('pii');
    expect(
      codes(
        evaluateDiff({ ...scoped, files: [file('pnpm-lock.yaml', { content: `${content}maintainer@example.org` })] }),
      ),
    ).toContain('pii');
  });
  it('allows sprite palette rows but refuses plausible email addresses', () => {
    const verdict = evaluateDiff(
      input({
        files: [
          file('sprites.js', {
            content: [
              '"x@@@@@@@x@x@j...abc"',
              '"@x@j.example"',
              'Contact alice@example.com',
              // RestoreBound sprites.js line 3811, refused by the release gate (core #1763).
              '  "...............j@j.jjjj@@@@@@@jjjj..j@j.............",',
              'Write to first.last+tag@mail.example.co.uk.',
            ].join('\n'),
          }),
        ],
      }),
    );
    expect(verdict.reasons.filter(({ code }) => code === 'pii')).toEqual([
      expect.objectContaining({ detail: 'personal information (email address) at line 3' }),
      expect.objectContaining({ detail: 'personal information (email address) at line 5' }),
    ]);
  });

  it('detects profile terms, email, phone, and street addresses without quoting matches', () => {
    const verdict = evaluateDiff(
      input({
        profileNames: ['Alice Example'],
        files: [
          file('credits.md', { content: 'Alice Example\nalice@example.com\n+1 (415) 555-1212\n123 Main Street\n' }),
        ],
      }),
    );
    const reasons = verdict.reasons.filter(({ code }) => code === 'pii');

    expect(reasons).toHaveLength(4);
    expect(reasons.every(({ detail }) => !detail.includes('Alice') && !detail.includes('alice@'))).toBe(true);
  });
});

describe('denylist rule', () => {
  it('denies blocklisted bytes and public agent artifacts', () => {
    const blockedSha = 'f'.repeat(64);
    const verdict = evaluateDiff(
      input({
        visibility: 'public',
        blocklist: new Set([blockedSha]),
        files: [file('assets/blocked.glb', { sha256: blockedSha }), file('run.workpad.md')],
      }),
    );

    expect(verdict.reasons).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ code: 'denylist', path: 'assets/blocked.glb' }),
        expect.objectContaining({ code: 'denylist', path: 'run.workpad.md', detail: 'agent artifact' }),
      ]),
    );
  });

  it('fails closed for a missing public blocklist and permits a missing private blocklist', () => {
    expect(evaluateDiff(input({ visibility: 'public', blocklist: null }))).toMatchObject({
      allowed: false,
      reasons: [expect.objectContaining({ code: 'denylist', detail: 'blocklist unavailable' })],
    });
    expect(evaluateDiff(input({ blocklist: null }))).toEqual({ allowed: true, reasons: [] });
  });
});

describe('rights rule', () => {
  const asset: LockEntry = {
    id: 't1:kenney-dungeon/barrel@1.0',
    sha256: cleanSha,
    path: 'assets/props/barrel.glb',
    source: 'vendored',
    license: 'CC0-1.0',
    rights: {
      uses: ['in-game'],
      audience: 'public',
      redistribution: 'free',
      attribution: null,
    },
    added: '2026-11-01',
  };
  const synty: LockEntry = {
    id: 't1:synty-polygon-dungeon/barrel@1.0',
    sha256: 'a'.repeat(64),
    path: 'Models/SM_Prop_Barrel.glb',
    source: 'library',
    license: 'LicenseRef-Synty',
    rights: {
      uses: ['in-game'],
      audience: 'private',
      redistribution: 'in-build',
      attribution: null,
    },
    added: '2026-11-01',
  };

  it('requires changed asset bytes to match the lock hash', () => {
    const verdict = evaluateDiff(
      input({ files: [file(asset.path, { sha256: 'f'.repeat(64) })], lockfile: lock([asset]) }),
    );
    expect(verdict.reasons).toContainEqual(
      expect.objectContaining({ code: 'rights', path: asset.path, detail: expect.stringContaining('sha256') }),
    );
  });

  it('allows placeholders only on draft diffs', () => {
    const placeholder = { ...asset, rights: { ...asset.rights, uses: ['placeholder' as const] } };
    const files = [file(asset.path)];
    expect(evaluateDiff(input({ files, lockfile: lock([placeholder]) }))).toEqual({ allowed: true, reasons: [] });
    expect(codes(evaluateTree(input({ draft: false, files, lockfile: lock([placeholder]) })))).toContain('rights');
  });

  it('allows a referenced private Synty asset in a private tree and rejects it when public', () => {
    // Library entries carry no repo file, so the tree has only the lock; their rights still gate publication.
    const files = [file('assets.lock.json')];
    expect(evaluateTree(input({ draft: false, files, lockfile: lock([synty]) }))).toEqual({
      allowed: true,
      reasons: [],
    });
    const publicVerdict = evaluateTree(input({ draft: false, visibility: 'public', files, lockfile: lock([synty]) }));
    expect(publicVerdict.reasons).toContainEqual(
      expect.objectContaining({ code: 'rights', path: synty.path, detail: expect.stringContaining(synty.id) }),
    );
  });

  it('allows a pack that forbids redistribution only in a private game in a private repo', () => {
    const snivel: LockEntry = {
      ...synty,
      id: 't1:pixel-frog-enemy-pack/snivel@1.0',
      path: 'Snivel/Idle.png',
      rights: { ...synty.rights, redistribution: 'none' },
    };
    const files = [file('assets.lock.json')];
    const family = { ...lock([snivel]), audience: 'private' as const };
    /* A lock that names no audience is a private game too: the instance is family-only (#2193). */
    for (const lockfile of [family, lock([snivel])]) {
      expect(evaluateTree(input({ draft: false, files, lockfile }))).toEqual({ allowed: true, reasons: [] });
    }
    for (const verdict of [
      evaluateTree(input({ draft: false, files, lockfile: { ...family, audience: 'public' as const } })),
      evaluateTree(input({ draft: false, visibility: 'public', files, lockfile: family })),
    ]) {
      expect(verdict.reasons).toContainEqual(
        expect.objectContaining({ code: 'rights', detail: expect.stringContaining(`${snivel.id}: rights prohibit`) }),
      );
    }
  });

  it('matches game-relative lock paths against a games-monorepo tree (RestoreBound 2026-12-02)', () => {
    // A monorepo tree names files under the game folder; the lock names them relative to it.
    const vendored = { ...asset, source: 'vendored' as const };
    const prefixed = [file(`games/restorebound/${asset.path}`), file('games/restorebound/assets.lock.json')];
    expect(
      evaluateTree(
        input({ draft: false, gamePath: 'games/restorebound', files: prefixed, lockfile: lock([vendored]) }),
      ),
    ).toEqual({ allowed: true, reasons: [] });
    const changed = [file(`games/restorebound/${asset.path}`, { sha256: 'f'.repeat(64) })];
    expect(
      evaluateDiff(input({ gamePath: 'games/restorebound', files: changed, lockfile: lock([vendored]) })).reasons,
    ).toContainEqual(expect.objectContaining({ detail: expect.stringContaining('sha256') }));
  });

  it('treats vendored companions as locked repo files and reports a missing one', () => {
    const companion = { path: 'assets/props/colormap.png', sha256: cleanSha };
    const vendored = { ...asset, source: 'vendored' as const, files: [companion] };
    expect(
      evaluateTree(
        input({ draft: false, files: [file(asset.path), file(companion.path)], lockfile: lock([vendored]) }),
      ),
    ).toEqual({ allowed: true, reasons: [] });
    const changedCompanion = [file(asset.path), file(companion.path, { sha256: 'f'.repeat(64) })];
    expect(evaluateDiff(input({ files: changedCompanion, lockfile: lock([vendored]) })).reasons).toEqual([
      expect.objectContaining({ path: companion.path, detail: expect.stringContaining('sha256') }),
    ]);
    expect(
      evaluateTree(input({ draft: false, files: [file(asset.path)], lockfile: lock([vendored]) })).reasons,
    ).toEqual([
      expect.objectContaining({
        path: companion.path,
        detail: expect.stringContaining('locked asset file is missing'),
      }),
    ]);
  });
});

describe('vendored rule', () => {
  const cc0: LockEntry = {
    id: 't1:kenney-dungeon/barrel@1.0',
    sha256: 'c'.repeat(64),
    path: 'assets/props/barrel.glb',
    source: 'vendored',
    license: 'CC0-1.0',
    rights: { uses: ['in-game'], audience: 'public', redistribution: 'free', attribution: null },
    added: '2026-11-01',
  };
  const png = (path: string, overrides: Partial<BoundaryFile> = {}): BoundaryFile =>
    file(path, { binary: true, bytes: 4096, content: undefined, ...overrides });

  it('refuses a stray PNG in assets/ naming the file, the rule and the fix', () => {
    expect(evaluateDiff(input({ files: [png('assets/stray.png')] }))).toEqual({
      allowed: false,
      reasons: [
        {
          code: 'rights',
          path: 'assets/stray.png',
          detail: expect.stringMatching(/library pack assets stay on the host.*Try: gm assets register$/u),
        },
      ],
    });
  });

  it('refuses a stray PNG in assets/ even without a lock', () => {
    expect(evaluateDiff(input({ lockfile: null, files: [png('assets/stray.png')] })).reasons).toEqual([
      expect.objectContaining({ code: 'rights', path: 'assets/stray.png', detail: expect.stringContaining('Try:') }),
    ]);
  });

  it('passes a vendored CC0 file', () => {
    const files = [png(cc0.path, { sha256: cc0.sha256 }), file('assets.lock.json')];
    expect(evaluateDiff(input({ files, lockfile: lock([cc0]) }))).toEqual({ allowed: true, reasons: [] });
    expect(evaluateTree(input({ draft: false, visibility: 'public', files, lockfile: lock([cc0]) }))).toEqual({
      allowed: true,
      reasons: [],
    });
  });

  it('passes a hash-matching legacy vendored entry without source', () => {
    const legacy = { ...cc0, source: undefined };
    const files = [png(legacy.path, { sha256: legacy.sha256 })];

    expect(evaluateDiff(input({ files, lockfile: lock([legacy]) }))).toEqual({ allowed: true, reasons: [] });
  });

  it('passes a vendored companion file matched by its files[] sha', () => {
    const textureSha = 'd'.repeat(64);
    const entry = { ...cc0, files: [{ path: 'assets/props/barrel.png', sha256: textureSha }] };
    const files = [png(cc0.path, { sha256: cc0.sha256 }), png('assets/props/barrel.png', { sha256: textureSha })];
    expect(evaluateDiff(input({ files, lockfile: lock([entry]) }))).toEqual({ allowed: true, reasons: [] });
  });

  it('tells agents to leave library entries on the host', () => {
    const library = { ...cc0, source: 'library' };
    const [reason] = evaluateDiff(
      input({ files: [png(cc0.path, { sha256: cc0.sha256 })], lockfile: lock([library]) }),
    ).reasons;
    expect(reason).toMatchObject({
      path: cc0.path,
      detail: expect.stringContaining('library pack assets stay on the host'),
    });
    expect(reason?.detail).not.toContain('gm assets vendor');
  });

  it('refuses a locked file whose rights do not allow redistribution, even marked vendored', () => {
    const synty = {
      ...cc0,
      id: 't1:synty-polygon-dungeon/barrel@1.0',
      rights: { ...cc0.rights, redistribution: 'in-build' as const },
    };
    const [reason] = evaluateDiff(
      input({ files: [png(cc0.path, { sha256: cc0.sha256 })], lockfile: lock([synty]) }),
    ).reasons;
    expect(reason).toMatchObject({ code: 'rights', path: cc0.path, detail: expect.stringContaining('redistribution') });
    expect(reason?.detail).not.toContain('gm assets vendor');
  });

  it('refuses a large binary outside assets/ and allows a small one', () => {
    const large = png('public/sprites/hero.png', { bytes: 32 * 1024 + 1 });
    expect(evaluateDiff(input({ files: [large] })).reasons).toEqual([
      expect.objectContaining({ code: 'rights', path: 'public/sprites/hero.png' }),
    ]);
    expect(evaluateDiff(input({ files: [png('public/favicon.ico', { bytes: 32 * 1024 })] }))).toEqual({
      allowed: true,
      reasons: [],
    });
  });

  it('ignores removed asset files', () => {
    expect(evaluateDiff(input({ files: [png('assets/old.png', { status: 'removed' })] }))).toEqual({
      allowed: true,
      reasons: [],
    });
  });
});

describe('game folder rule', () => {
  const gamePath = 'games/castle-game';

  it('allows a change anywhere inside the game folder', () => {
    const files = [
      file(`${gamePath}/index.html`),
      file(`${gamePath}/design/design.json`),
      file(`${gamePath}/packages/local/ui.ts`),
    ];
    expect(evaluateDiff(input({ files, gamePath }))).toEqual({ allowed: true, reasons: [] });
  });

  it('allows only the matching game allowlist outside the game folder', () => {
    expect(evaluateDiff(input({ files: [file('docs/castle-game/assets.allow.json')], gamePath }))).toEqual({
      allowed: true,
      reasons: [],
    });
    expect(evaluateDiff(input({ files: [file('docs/castle-game/assets.pack-rules.json')], gamePath }))).toEqual({
      allowed: true,
      reasons: [],
    });
    expect(evaluateDiff(input({ files: [file('docs/castle-game/assets.scope.json')], gamePath }))).toEqual({
      allowed: true,
      reasons: [],
    });
    for (const path of [
      'docs/castle-game/other.json',
      'docs/other/assets.allow.json',
      'docs/other/assets.pack-rules.json',
      'docs/other/assets.scope.json',
    ]) {
      expect(evaluateDiff(input({ files: [file(path)], gamePath })).reasons).toEqual(
        expect.arrayContaining([expect.objectContaining({ code: 'path', path })]),
      );
    }
  });

  it("refuses a file in another game's folder", () => {
    const files = [file(`${gamePath}/index.html`), file('games/puzzle-game/index.html')];
    const [reason] = evaluateDiff(input({ files, gamePath })).reasons;
    expect(reason).toMatchObject({ code: 'path', path: 'games/puzzle-game/index.html' });
  });

  it('refuses a repository-root file such as a workflow or a package manifest', () => {
    const files = [file('.github/workflows/ci.yml'), file('package.json')];
    const flagged = evaluateDiff(input({ files, gamePath })).reasons.map(({ path }) => path);
    // The path rule also owns the workflow, so assert the game folder rule named both files rather than a count.
    expect(flagged).toContain('.github/workflows/ci.yml');
    expect(flagged).toContain('package.json');
  });

  it('refuses packages/ unless the change is an approved promotion', () => {
    const files = [file('packages/shared/ui.ts')];
    expect(codes(evaluateDiff(input({ files, gamePath })))).toEqual(['path']);
    expect(evaluateDiff(input({ files, gamePath, promotion: true }))).toEqual({ allowed: true, reasons: [] });
  });

  it("lets a standalone game edit its own repository's root but still refuses protected paths", () => {
    const source = [file('src/game.ts'), file('package.json'), file('levels/one.json')];
    expect(evaluateDiff(input({ files: source, gamePath: '' }))).toEqual({ allowed: true, reasons: [] });
    const flagged = evaluateDiff(input({ files: [file('.github/workflows/ci.yml')], gamePath: '' })).reasons;
    expect(flagged).toEqual(
      expect.arrayContaining([expect.objectContaining({ code: 'path', path: '.github/workflows/ci.yml' })]),
    );
  });

  it('leaves a change with no game folder to the repository-wide rules', () => {
    expect(evaluateDiff(input({ files: [file('docs/ops/self-host.md')] }))).toEqual({ allowed: true, reasons: [] });
  });
});
