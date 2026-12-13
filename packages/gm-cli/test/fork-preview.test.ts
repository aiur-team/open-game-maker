import { execFileSync } from 'node:child_process';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join } from 'node:path';
import { creditsDocumentSchema, DesignDocSchema, gameManifestSchema } from '@ogm/contracts';
import { expect, it, vi } from 'vitest';

import { gm, tempDir } from './helpers.js';

const token = `${Buffer.from(JSON.stringify({ game: 'space-game' })).toString('base64url')}.signature`;
const rootManifest = {
  id: 'fixture',
  sdk: '^1.0.0',
  title: 'Fixture',
  inputs: { actions: {} },
  presentation: { orientation: 'any', minLogical: { w: 320, h: 180 }, fit: 'responsive' },
  view: 'topdown',
  dimension: '2d',
  capabilities: [],
  palette: { categories: [], items: [] },
  tools: [],
  gizmos: {},
  saves: false,
  controls: [],
  overrides: { aliases: {}, retired: [] },
};

it('isolates a root pnpm preview and permits ignored injected skills', async () => {
  const area = tempDir('fork-pnpm-preview-');
  const root = join(area, 'checkout');
  const bin = join(area, 'bin');
  mkdirSync(root);
  mkdirSync(bin);
  const git = (...args: string[]) =>
    execFileSync('git', ['-C', root, '-c', 'user.name=Test', '-c', 'user.email=test@example.test', ...args], {
      encoding: 'utf8',
    }).trim();
  git('init', '-q', '-b', 'aiur/42');
  writeFileSync(join(root, 'package.json'), JSON.stringify({ scripts: { build: 'vite build' } }));
  writeFileSync(join(root, 'gm.manifest.json'), '{}');
  writeFileSync(join(root, 'manifest.json'), JSON.stringify(rootManifest));
  writeFileSync(
    join(root, '.gitignore'),
    '.gm/\n.claude/\ndist/\nnode_modules/\npublic/a/\npublic/assets/*\n!public/assets/retained-source.txt\n',
  );
  writeFileSync(join(root, 'source.txt'), 'fork source');
  mkdirSync(join(root, 'public/assets'), { recursive: true });
  writeFileSync(join(root, 'public/assets/retained-source.txt'), 'upstream source');
  git('add', '.');
  git('commit', '-qm', 'source');
  mkdirSync(join(root, 'public/a'), { recursive: true });
  writeFileSync(join(root, 'public/a/asset'), 'previous generation');
  mkdirSync(join(root, '.claude/skills/gm-core'), { recursive: true });
  writeFileSync(join(root, '.claude/skills/gm-core/SKILL.md'), 'injected');
  mkdirSync(join(root, '.gm/context'), { recursive: true });
  writeFileSync(join(root, '.gm/context/preview.json'), JSON.stringify({ token }));
  writeFileSync(join(root, '.git/info/exclude'), '/.aiur-runtime/\n/logs/\n/.claude/settings.local.json\n');
  writeFileSync(join(root, '.claude/settings.local.json'), '{}');
  for (const directory of ['.aiur-runtime', 'logs']) {
    mkdirSync(join(root, directory));
    writeFileSync(join(root, directory, 'state'), 'Aiur runtime data');
  }
  const marker = join(area, 'sandbox-ran');
  const archiveMarker = join(area, 'host-archive-ran');
  const historyRoot = join(area, 'history');
  mkdirSync(historyRoot, { mode: 0o700 });
  writeFileSync(
    join(bin, 'codex'),
    `#!/bin/sh\ntouch ${JSON.stringify(marker)}\nwhile [ "$1" != -- ]; do shift; done\nshift\nexec "$@"\n`,
    { mode: 0o755 },
  );
  writeFileSync(
    join(bin, 'pnpm'),
    '#!/bin/sh\nset -eu\ntest -z "${GITHUB_TOKEN+x}"\ntest -d "$OGM_ASSETS_ROOT/packs"\ntest ! -e public/a/asset\ntest "$(cat public/assets/retained-source.txt)" = "upstream source"\nmkdir -p public/a public/assets\nprintf generated > public/a/asset\nprintf generated > public/assets/manifest.json\nwhile [ "$1" != --outDir ]; do shift; done\nshift\nout="$1"\nmkdir -p "$out/design"\ncp source.txt "$out/index.html"\ncp manifest.json "$out/manifest.json"\nprintf \'{"schemaVersion":1,"globals":{},"entities":{}}\' > "$out/design/design.json"\nprintf \'{"version":1,"packs":[]}\' > "$out/credits.json"\n',
    { mode: 0o755 },
  );
  writeFileSync(join(bin, 'tar'), `#!/bin/sh\ntouch ${JSON.stringify(archiveMarker)}\nexec /usr/bin/tar "$@"\n`, {
    mode: 0o755,
  });
  let sent = false;
  const relay = setInterval(() => {
    const directory = join(root, '.gm/preview');
    if (!existsSync(directory)) return;
    const name = readdirSync(directory).find((file) => file.endsWith('.json'));
    if (!name) return;
    sent = true;
    writeFileSync(
      join(directory, name.replace(/\.json$/, '.response')),
      '{"state":"done","gameId":"g_fork","buildId":"preview-fork"}',
    );
  }, 20);
  try {
    const env = {
      PATH: `${bin}:${process.env.PATH ?? ''}`,
      GITHUB_TOKEN: 'host-secret',
      OGM_FORK_ASSET_HISTORY_DIR: historyRoot,
    };
    const result = await gm(['preview'], { cwd: root, env });
    expect(result.code, result.err.join('\n')).toBe(0);
    expect(sent).toBe(true);
    expect(existsSync(marker)).toBe(true);
    expect(existsSync(archiveMarker)).toBe(true);
    expect(existsSync(join(root, 'dist'))).toBe(false);
    expect(readFileSync(join(root, 'public/a/asset'), 'utf8')).toBe('generated');
    expect(result.err.join('\n')).toContain('previous generated assets kept at');
    const history = readdirSync(historyRoot)[0]!;
    expect(readFileSync(join(historyRoot, history, 'previous-assets/public/a/asset'), 'utf8')).toBe(
      'previous generation',
    );

    mkdirSync(join(root, 'achievements.json'));
    writeFileSync(join(root, 'achievements.json', 'README.md'), 'This is a directory, not game metadata.');
    git('add', 'achievements.json');
    git('commit', '-qm', 'invalid optional metadata');
    sent = false;
    const invalid = await gm(['preview'], { cwd: root, env });
    expect(invalid.code).toBe(1);
    expect(invalid.err.join('\n')).toContain('fork preview metadata must be a regular file');
    expect(sent).toBe(false);
  } finally {
    clearInterval(relay);
    rmSync(area, { recursive: true, force: true });
  }
}, 120_000);

it('posts a standalone host review using its registered slug', async () => {
  const root = tempDir('fork-host-review-');
  execFileSync('git', ['-C', root, 'init', '-q']);
  writeFileSync(join(root, 'gm.manifest.json'), '{}');
  const secret = join(root, 'secret');
  writeFileSync(secret, 'fixture');
  const round = join(root, 'round.json');
  writeFileSync(
    round,
    JSON.stringify({
      id: '11111111-1111-4111-8111-111111111111',
      track: 'game',
      phase: 'prototype',
      category: 'gameplay',
      ticket: '42',
      sha: 'a'.repeat(40),
      question: 'How does it play?',
      media: [{ kind: 'build', ref: 'live', scenario: 'start', notes: ['checked'] }],
    }),
  );
  const request = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('{}', { status: 200 }));
  try {
    const result = await gm(['review', 'post', round, '--game', 'space-game'], {
      cwd: root,
      env: { OGM_INTERNAL_URL: 'http://127.0.0.1:1234', OGM_HOOK_SECRET_FILE: secret },
    });
    expect(result.code, result.err.join('\n')).toBe(0);
    expect(request.mock.calls[0]![0]).toBe('http://127.0.0.1:1234/internal/games/space-game/review-rounds');
  } finally {
    request.mockRestore();
    rmSync(root, { recursive: true, force: true });
  }
});

it('builds the changed root source with npm and sends the fork game and branch snapshot to the relay', async () => {
  const dir = tempDir('fork-preview-');
  const upstream = join(dir, 'upstream');
  const fork = join(dir, 'fork-workspace');
  mkdirSync(upstream);
  const git = (cwd: string, ...args: string[]) =>
    execFileSync('git', ['-C', cwd, '-c', 'user.name=Test', '-c', 'user.email=test@example.test', ...args], {
      encoding: 'utf8',
    }).trim();
  git(upstream, 'init', '-q', '-b', 'main');
  writeFileSync(
    join(upstream, 'ogm-manifest.json'),
    JSON.stringify({
      id: 'fixture',
      sdk: '^1.0.0',
      title: 'Fixture',
      inputs: { actions: {} },
      presentation: { orientation: 'any', minLogical: { w: 320, h: 180 }, fit: 'responsive' },
      view: 'topdown',
      dimension: '2d',
      capabilities: [],
      palette: { categories: [], items: [] },
      tools: [],
      gizmos: {},
      saves: false,
      controls: [],
      overrides: { aliases: {}, retired: [] },
    }),
  );
  mkdirSync(join(upstream, 'client'));
  writeFileSync(join(upstream, 'client/package.json'), '{}');
  writeFileSync(join(upstream, 'client/manifest.json'), '{}');
  writeFileSync(join(upstream, 'client/gm.manifest.json'), '{}');
  writeFileSync(join(upstream, 'package.json'), JSON.stringify({ scripts: { build: 'node build.cjs' } }));
  writeFileSync(join(upstream, '.gitignore'), '.gm/\n');
  const npm = join(dirname(realpathSync(process.execPath)), 'npm');
  execFileSync(npm, ['install', '--package-lock-only', '--ignore-scripts', '--offline', '--no-audit', '--no-fund'], {
    cwd: upstream,
    env: { PATH: `${dirname(npm)}:${process.env.PATH ?? ''}`, HOME: dir },
  });
  writeFileSync(join(upstream, '.ogm-build.json'), '{"version":1,"packageManager":"npm"}');
  writeFileSync(join(upstream, 'source.txt'), 'upstream');
  writeFileSync(
    join(upstream, 'build.cjs'),
    [
      "const fs = require('node:fs');",
      "const path = require('node:path');",
      "if (process.argv.length !== 2) throw Error('unexpected build flags');",
      "if (process.env.GITHUB_TOKEN) throw Error('host credentials leaked');",
      'const out = process.env.OGM_BUILD_OUTPUT_DIR;',
      "fs.mkdirSync(path.join(out, 'design'), { recursive: true });",
      "fs.copyFileSync('source.txt', path.join(out, 'index.html'));",
      "fs.copyFileSync('ogm-manifest.json', path.join(out, 'manifest.json'));",
      "fs.writeFileSync(path.join(out, 'design/design.json'), JSON.stringify({schemaVersion:1, globals:{}, entities:{}}));",
      "fs.writeFileSync(path.join(out, 'credits.json'), JSON.stringify({version:1, packs:[]}));",
    ].join('\n'),
  );
  git(upstream, 'add', '.');
  git(upstream, 'commit', '-qm', 'original');
  const upstreamSha = git(upstream, 'rev-parse', 'HEAD');
  execFileSync('git', ['clone', '-q', upstream, fork]);
  git(fork, 'switch', '-qc', 'aiur/42-fork');
  writeFileSync(join(fork, 'source.txt'), 'fork change');
  git(fork, 'commit', '-qam', 'change root source');
  const sha = git(fork, 'rev-parse', 'HEAD');
  mkdirSync(join(fork, '.gm/context'), { recursive: true });
  writeFileSync(join(fork, '.gm/context/preview.json'), JSON.stringify({ token }));
  const bin = join(dir, 'bin');
  mkdirSync(bin);
  writeFileSync(join(bin, 'codex'), '#!/bin/sh\nwhile [ "$1" != -- ]; do shift; done\nshift\nexec "$@"\n');
  chmodSync(join(bin, 'codex'), 0o755);
  let sent: { slug: string; ticket: string; sha: string; branch: string } | undefined;
  let archive: Buffer | undefined;
  const relay = setInterval(() => {
    const directory = join(fork, '.gm/preview');
    if (!existsSync(directory)) return;
    const name = readdirSync(directory).find((file) => file.endsWith('.json'));
    if (!name) return;
    sent = JSON.parse(readFileSync(join(directory, name), 'utf8')) as typeof sent;
    archive = readFileSync(join(directory, name.replace(/\.json$/, '.tgz')));
    writeFileSync(
      join(directory, name.replace(/\.json$/, '.response')),
      '{"state":"done","gameId":"g_fork","buildId":"preview-fork"}',
    );
  }, 20);
  try {
    const result = await gm(['preview', '--branch', 'branch-a', '--json'], {
      cwd: join(fork, 'client'),
      env: {
        PATH: `${bin}:${dirname(realpathSync(process.execPath))}:${process.env.PATH ?? ''}`,
        HOME: dir,
        GITHUB_TOKEN: 'not-for-game-code',
      },
    });
    expect(result.code, result.err.join('\n')).toBe(0);
    expect(sent).toMatchObject({ slug: 'space-game', ticket: '42', sha, branch: 'branch-a' });
    const tar = join(dir, 'preview.tgz');
    writeFileSync(tar, archive!);
    expect(execFileSync('tar', ['-xOzf', tar, './index.html'], { encoding: 'utf8' })).toBe('fork change');
    const archived = (file: string) =>
      JSON.parse(execFileSync('tar', ['-xOzf', tar, `./${file}`], { encoding: 'utf8' })) as unknown;
    expect(gameManifestSchema.safeParse(archived('manifest.json')).success).toBe(true);
    expect(DesignDocSchema.safeParse(archived('design/design.json')).success).toBe(true);
    expect(creditsDocumentSchema.safeParse(archived('credits.json')).success).toBe(true);
    expect(git(upstream, 'rev-parse', 'HEAD')).toBe(upstreamSha);
    expect(readFileSync(join(upstream, 'source.txt'), 'utf8')).toBe('upstream');
    const privateFile = join(dir, 'private.txt');
    writeFileSync(privateFile, 'must not be read');
    writeFileSync(
      join(fork, 'build.cjs'),
      `const fs = require('node:fs'); fs.mkdirSync(process.env.OGM_BUILD_OUTPUT_DIR, {recursive:true}); fs.symlinkSync(${JSON.stringify(privateFile)}, process.env.OGM_BUILD_OUTPUT_DIR + '/index.html');`,
    );
    git(fork, 'commit', '-qam', 'bad linked output');
    const linked = await gm(['preview', '--branch', 'branch-a'], {
      cwd: fork,
      env: { PATH: `${bin}:${dirname(realpathSync(process.execPath))}:${process.env.PATH ?? ''}`, HOME: dir },
    });
    expect(linked.code).toBe(1);
    expect(linked.err.join('\n')).toContain('preview builds cannot contain symbolic links');
    writeFileSync(join(fork, 'source.txt'), 'not committed');
    const dirty = await gm(['preview', '--branch', 'branch-a'], { cwd: fork });
    expect(dirty.code).toBe(1);
    expect(dirty.err.join('\n')).toContain('commit the standalone game source');
  } finally {
    clearInterval(relay);
    rmSync(dir, { recursive: true, force: true });
  }
}, 120_000);

it('uses the scoped game identity when recording review changes from a root workspace', async () => {
  const root = tempDir('fork-review-changed-');
  execFileSync('git', ['-C', root, 'init', '-q']);
  writeFileSync(join(root, 'gm.manifest.json'), '{}');
  mkdirSync(join(root, '.gm/context'), { recursive: true });
  writeFileSync(join(root, '.gm/context/preview.json'), JSON.stringify({ token }));
  let slug = '';
  const relay = setInterval(() => {
    const directory = join(root, '.gm/preview');
    if (!existsSync(directory)) return;
    const name = readdirSync(directory).find((file) => file.endsWith('.json'));
    if (!name) return;
    slug = (JSON.parse(readFileSync(join(directory, name), 'utf8')) as { slug: string }).slug;
    writeFileSync(join(directory, name.replace(/\.json$/, '.response')), '{"state":"done"}');
  }, 20);
  try {
    const result = await gm(['review', 'changed', '42', '11111111-1111-1111-1111-111111111111', 'a'.repeat(40), '7'], {
      cwd: root,
    });
    expect(result.code, result.err.join('\n')).toBe(0);
    expect(slug).toBe('space-game');
  } finally {
    clearInterval(relay);
    rmSync(root, { recursive: true, force: true });
  }
});

it.each(['gm.manifest.json', 'manifest.json', 'no manifest', 'ambiguous path'])(
  'rejects a scoped review from another nested game with %s and a root manifest',
  async (manifest) => {
    const root = tempDir('fork-review-mixed-');
    const nested = join(root, 'games', 'other');
    execFileSync('git', ['-C', root, 'init', '-q']);
    mkdirSync(nested, { recursive: true });
    mkdirSync(join(root, '.gm/context'), { recursive: true });
    writeFileSync(join(root, 'gm.manifest.json'), '{}');
    if (manifest !== 'no manifest' && manifest !== 'ambiguous path') writeFileSync(join(nested, manifest), '{}');
    if (manifest === 'manifest.json') writeFileSync(join(nested, 'package.json'), '{}');
    if (manifest === 'ambiguous path') writeFileSync(join(root, 'package.json'), '{}');
    writeFileSync(join(root, '.gm/context/preview.json'), JSON.stringify({ token }));
    const round = join(root, 'round.json');
    writeFileSync(
      round,
      JSON.stringify({
        id: '11111111-1111-4111-8111-111111111111',
        track: 'game',
        phase: 'prototype',
        category: 'gameplay',
        ticket: '42',
        sha: 'a'.repeat(40),
        question: 'How does it play?',
        media: [{ kind: 'build', ref: 'live', scenario: 'start', notes: ['checked'] }],
      }),
    );
    let sent = false;
    const relay = setInterval(() => {
      const directory = join(root, '.gm/preview');
      if (!existsSync(directory)) return;
      const name = readdirSync(directory).find((file) => file.endsWith('.json'));
      if (!name) return;
      sent = true;
      writeFileSync(
        join(directory, name.replace(/\.json$/, '.response')),
        JSON.stringify({ state: 'done', id: '11111111-1111-4111-8111-111111111111', round: 1 }),
      );
    }, 20);
    try {
      const result = await gm(['review', 'post', round], { cwd: nested });
      expect(result.code).toBe(1);
      expect(result.err.join('\n')).toContain(
        manifest === 'ambiguous path'
          ? 'ambiguous game location'
          : 'game_mismatch: token game space-game, current game other',
      );
      expect(sent).toBe(false);
    } finally {
      clearInterval(relay);
      rmSync(root, { recursive: true, force: true });
    }
  },
);

it.each(['gm.manifest.json', 'manifest.json'])(
  'posts a root fork review with %s from the repository root',
  async (manifest) => {
    const root = tempDir('fork-review-root-');
    execFileSync('git', ['-C', root, 'init', '-q']);
    writeFileSync(join(root, manifest), manifest === 'manifest.json' ? JSON.stringify(rootManifest) : '{}');
    writeFileSync(join(root, 'package.json'), '{}');
    mkdirSync(join(root, 'games', 'engine'), { recursive: true });
    mkdirSync(join(root, '.gm/context'), { recursive: true });
    writeFileSync(join(root, '.gm/context/preview.json'), JSON.stringify({ token }));
    const id = '11111111-1111-4111-8111-111111111111';
    const round = join(root, 'round.json');
    writeFileSync(
      round,
      JSON.stringify({
        id,
        track: 'game',
        phase: 'prototype',
        category: 'gameplay',
        ticket: '42',
        sha: 'a'.repeat(40),
        question: 'How does it play?',
        media: [{ kind: 'build', ref: 'live', scenario: 'start', notes: ['checked'] }],
      }),
    );
    let slug = '';
    const relay = setInterval(() => {
      const directory = join(root, '.gm/preview');
      if (!existsSync(directory)) return;
      const name = readdirSync(directory).find((file) => file.endsWith('.json'));
      if (!name) return;
      slug = (JSON.parse(readFileSync(join(directory, name), 'utf8')) as { slug: string }).slug;
      writeFileSync(
        join(directory, name.replace(/\.json$/, '.response')),
        JSON.stringify({ state: 'done', id, round: 1 }),
      );
    }, 20);
    try {
      const result = await gm(['review', 'post', round], { cwd: root });
      expect(result.code, result.err.join('\n')).toBe(0);
      expect(slug).toBe('space-game');
    } finally {
      clearInterval(relay);
      rmSync(root, { recursive: true, force: true });
    }
  },
);
