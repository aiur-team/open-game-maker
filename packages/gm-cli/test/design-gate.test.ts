import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { expect, it } from 'vitest';
import { gm, tempDir } from './helpers.js';

/*
 * #2064: mock -> prototype is enforced by gates, not skill advice. Kevin 2026-12-05: "make sure these new gates don't
 * slow down or block unrelated tickets, only prototypes that have mocks already". Each gate must therefore hold work
 * that claims a design without copying it, and leave every other ticket exactly as it was.
 */

function repo(files: Record<string, string> = {}): { root: string; commit(files: Record<string, string>): void } {
  const root = tempDir('gm-design-gate-');
  const git = (...args: string[]) =>
    execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.test', ...args], {
      cwd: root,
      stdio: 'ignore',
    });
  const commit = (next: Record<string, string>) => {
    for (const [path, text] of Object.entries(next)) {
      mkdirSync(dirname(join(root, path)), { recursive: true });
      writeFileSync(join(root, path), text);
    }
    git('add', '-A');
    git('commit', '--allow-empty', '-m', 'step');
  };
  git('init', '-b', 'main');
  commit({ 'README.md': 'x', ...files });
  return { root, commit };
}

async function gate(root: string, labels: string[], body: string) {
  writeFileSync(join(root, 'issue.json'), JSON.stringify({ labels: labels.map((name) => ({ name })), body }));
  return gm(['design', 'gate', '7', '--issue', 'issue.json'], { cwd: root });
}

it('lets a UI ticket with no mock or design claim through untouched', { timeout: 60_000 }, async () => {
  const { root } = repo();
  for (const labels of [
    ['role:ui'],
    ['role:ui', 'phase:prototype'],
    ['role:design'],
    ['role:visual', 'phase:build'],
    ['role:gameplay', 'phase:build'],
  ]) {
    const result = await gate(root, labels, 'Make the HUD readable.');
    expect(result.code).toBe(0);
    expect(result.out.join('\n')).toContain('not gated');
  }
});

it(
  'holds a ticket marked design:approved whose design source is not in the repository',
  { timeout: 60_000 },
  async () => {
    const { root } = repo();
    expect((await gate(root, ['role:ui', 'design:approved'], 'Build it.')).err.join('\n')).toContain('no Design: line');
    const named = await gate(
      root,
      ['role:ui', 'design:approved'],
      'Design: https://claude.ai/design/p/abc\nSource: games/blobs/design/versus-play/',
    );
    expect(named.code).toBe(1);
    expect(named.err.join('\n')).toContain('not in the repository');
    const unnamed = await gate(root, ['role:ui', 'design:approved'], 'Design: https://claude.ai/design/p/abc');
    expect(unnamed.code).toBe(1);
    expect(unnamed.err.join('\n')).toContain('no exported design source path');
  },
);

it(
  'holds a UI build-rung ticket without a source, and passes once the export is committed',
  { timeout: 60_000 },
  async () => {
    const { root, commit } = repo();
    const body = 'Design: https://claude.ai/design/p/abc\nExport: `games/blobs/design/versus-play/index.html`.';
    for (const role of ['role:ui', 'role:design'])
      expect((await gate(root, [role, 'phase:build'], body)).code, role).toBe(1);
    commit({ 'games/blobs/design/versus-play/index.html': '<div data-part="board"></div>' });
    const result = await gate(root, ['role:ui', 'phase:build'], body);
    expect(result.code).toBe(0);
    expect(result.out.join('\n')).toContain('pass (games/blobs/design/versus-play/index.html)');
  },
);

it(
  'does not accept an empty export directory or a path outside the repository as a source',
  { timeout: 60_000 },
  async () => {
    const { root } = repo();
    mkdirSync(join(root, 'docs/design/menu'), { recursive: true });
    for (const source of ['docs/design/menu/', 'docs/design/../../../etc/passwd'])
      expect((await gate(root, ['design:approved'], `Design: x\n${source}`)).code).toBe(1);
  },
);

const decisions = (screens: object) => JSON.stringify({ screens });
const designed = {
  'games/blobs/package.json': '{}',
  'games/blobs/review/decisions.json': decisions({
    'versus-play': { target: 'review/1410/01-idle.png', source: 'design/versus-play/index.html' },
    title: { target: 'review/30/title.png' },
  }),
  'games/blobs/review/1410/01-idle.png': 'png',
  'games/blobs/design/versus-play/index.html': '<div></div>',
  'games/blobs/src/ui/versus-play.ts': 'export {}',
  'games/blobs/src/audio/mix.ts': 'export {}',
  'games/dusk-helm/package.json': '{}',
  'games/dusk-helm/src/title.ts': 'export {}',
};

async function changed(root: string, base: string) {
  const result = await gm(['design', 'changed', base], { cwd: root });
  expect(result.code).toBe(0);
  return result.out;
}

it('selects only the design screens a change touches', { timeout: 60_000 }, async () => {
  const { root, commit } = repo(designed);
  const base = () => execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim();
  for (const [files, expected] of [
    [{ 'games/blobs/src/ui/versus-play.ts': 'export const off = 1;' }, ['blobs versus-play']],
    [{ 'games/blobs/design/versus-play/style.css': 'a{}' }, ['blobs versus-play']],
    [{ 'games/blobs/review/1410/01-idle.png': 'new' }, ['blobs versus-play']],
    [{ 'games/blobs/src/audio/mix.ts': 'export const loud = 1;' }, []],
    [{ 'games/dusk-helm/src/title.ts': 'export const x = 1;' }, []],
    [{ 'docs/notes.md': 'x' }, []],
  ] as const) {
    const before = base();
    commit(files);
    expect(await changed(root, before)).toEqual(expected);
  }
});

it('treats a changed decisions entry as touching only that screen', { timeout: 60_000 }, async () => {
  const { root, commit } = repo(designed);
  const before = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim();
  commit({
    'games/blobs/review/decisions.json': decisions({
      'versus-play': { target: 'review/1410/01-idle.png', source: 'design/versus-play/index.html' },
      title: { target: 'review/30/title-v2.png' },
    }),
  });
  expect(await changed(root, before)).toEqual([]);
  const next = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim();
  commit({
    'games/blobs/review/decisions.json': decisions({
      'versus-play': { target: 'review/1410/01-idle.png', source: 'design/versus-play/index.html', scenario: 'idle' },
      title: { target: 'review/30/title-v2.png' },
    }),
  });
  expect(await changed(root, next)).toEqual(['blobs versus-play']);
});

it('ignores deleted review media named after a screen but not a deleted target', { timeout: 60_000 }, async () => {
  /* #2350: moving review media out of a game (open-games #1658) ran versus-play parity, which main fails the same way,
     so a PR that changes no rendered pixel could not merge. */
  const { root, commit } = repo({
    ...designed,
    'games/blobs/review/149/versus-play/old-still.png': 'png',
    'games/blobs/design/flow/versus-play.png': 'png',
  });
  const head = () => execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim();
  const remove = (...paths: string[]) => {
    execFileSync('git', ['rm', '-q', ...paths], { cwd: root });
    commit({});
  };
  let before = head();
  remove('games/blobs/review/149/versus-play/old-still.png', 'games/blobs/design/flow/versus-play.png');
  expect(await changed(root, before)).toEqual([]);
  before = head();
  remove('games/blobs/review/1410/01-idle.png');
  expect(await changed(root, before)).toEqual(['blobs versus-play']);
});
