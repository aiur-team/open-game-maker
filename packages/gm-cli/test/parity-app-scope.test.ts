import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';
import { gm, tempDir } from './helpers.js';

const inventory = (screens: object) => JSON.stringify({ screens });
const designed = {
  source: 'prototypes/approved.html',
  resources: ['prototypes/glass.css'],
  implementation: ['apps/web/src/routes/new/', 'apps/web/src/components/glass/Glass.tsx'],
  route: '/new',
  fixture: 'new-game',
  fonts: [],
};

function repo() {
  const root = tempDir('gm-app-parity-scope-');
  const git = (...args: string[]) =>
    execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.test', ...args], {
      cwd: root,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
  const commit = (files: Record<string, string>) => {
    for (const [path, contents] of Object.entries(files)) {
      mkdirSync(dirname(join(root, path)), { recursive: true });
      writeFileSync(join(root, path), contents);
    }
    git('add', '-A');
    git('commit', '--allow-empty', '-m', 'fixture');
  };
  git('init', '-b', 'main');
  commit({
    'apps/web/design-parity/screens.json': inventory({ 'new-game': designed, pending: { route: '/later' } }),
    'prototypes/approved.html': '<div>approved</div>',
    'prototypes/glass.css': 'body {}',
    'apps/web/src/routes/new/screen.ts': 'a',
    'apps/web/src/components/glass/Glass.tsx': 'a',
    'apps/web/src/routes/unrelated/route.ts': 'a',
  });
  return { root, git, commit };
}

it('selects only designed app screens affected by source, resources, implementation or their own inventory entry', async () => {
  const { root, git, commit } = repo();
  for (const [files, expected] of [
    [{ 'apps/web/src/routes/new/screen.ts': 'b' }, ['app new-game']],
    [{ 'apps/web/src/components/glass/Glass.tsx': 'b' }, ['app new-game']],
    [{ 'apps/web/src/routes/new/screen.test.tsx': 'test-only change' }, []],
    [{ 'apps/web/src/routes/new/__tests__/screen.ts': 'test-only change' }, []],
    [{ 'prototypes/approved.html': 'changed' }, ['app new-game']],
    [{ 'prototypes/glass.css': 'body { color: red }' }, ['app new-game']],
    [{ 'apps/web/src/routes/unrelated/route.ts': 'b' }, []],
    [{ 'apps/web/design-parity/screens.json': inventory({ 'new-game': designed, pending: { route: '/other' } }) }, []],
    [
      { 'apps/web/design-parity/screens.json': inventory({ 'new-game': { ...designed, route: '/new?step=genre' } }) },
      ['app new-game'],
    ],
  ] as const) {
    const before = git('rev-parse', 'HEAD');
    commit(files);
    const result = await gm(['design', 'changed', before, '--app'], { cwd: root });
    expect(result.code, result.err.join('\n')).toBe(0);
    expect(result.out).toEqual(expected);
  }
});

it('preserves the existing game-only output unless --app is requested', async () => {
  const { root, git, commit } = repo();
  const before = git('rev-parse', 'HEAD');
  commit({ 'prototypes/approved.html': 'changed' });
  expect((await gm(['design', 'changed', before], { cwd: root })).out).toEqual([]);
  const result = await gm(['design', 'changed', before, '--app', '--json'], { cwd: root });
  expect(JSON.parse(result.out.join('\n'))).toEqual([{ app: true, screen: 'new-game' }]);
});

it('selects the real app screen when its canvas, offline resources or visible app files change', async () => {
  const { root, git, commit } = repo();
  const realInventory = fileURLToPath(new URL('../../../apps/web/design-parity/screens.json', import.meta.url));
  commit({ 'apps/web/design-parity/screens.json': readFileSync(realInventory, 'utf8') });
  for (const path of [
    'apps/web/src/icons.ts',
    'apps/web/src/components/Icon.tsx',
    'apps/web/src/components/MenuCircle.tsx',
    'apps/web/src/features/commands-inbox/GlowBackdrop.tsx',
    'apps/web/src/features/commands-inbox/review-glass.css',
    'apps/web/src/features/settings/text-scale.ts',
    'apps/web/src/features/editor/hud/settings.ts',
    'prototypes/ui/new-game/stills/genre-390x844.png',
    'docs/design/ux-canvas/project/catalogue.css',
    'docs/design/ux-canvas/project/glass.css',
    'docs/design/ux-canvas/project/support.js',
    'apps/web/design-parity/fonts/Nunito.ttf',
    'apps/web/public/brand/gm.webp',
    'apps/web/index.html',
    'apps/web/src/main.tsx',
    'docs/design/ux-canvas/project/NgLogo.dc.html',
  ]) {
    const before = git('rev-parse', 'HEAD');
    commit({ [path]: 'changed' });
    // Each screen owns its design; shared app files and offline resources select every screen that uses them.
    const selected = (await gm(['design', 'changed', before, '--app'], { cwd: root })).out;
    if (path.endsWith('NgLogo.dc.html'))
      expect(selected, path).toEqual(['app new-game-logo', 'app new-game-logo-desktop', 'app new-game-logo-landscape']);
    else if (path.startsWith('prototypes/ui/new-game/')) expect(selected, path).toEqual(['app new-game']);
    else if (path.startsWith('docs/design/ux-canvas/')) expect(selected, path).toContain('app new-game-logo');
    else expect(selected, path).toEqual(expect.arrayContaining(['app new-game', 'app new-game-logo']));
  }
  const before = git('rev-parse', 'HEAD');
  commit({
    'prototypes/ogm-glass/NgGenre.html': 'old export',
    'docs/design/ux-canvas/project/Settings.dc.html': 'unregistered artboard',
  });
  const result = await gm(['design', 'changed', before, '--app'], { cwd: root });
  expect(result.code, result.err.join('\n')).toBe(0);
  expect(result.out).toEqual([]);
});

it('rejects app routes that could escape the local app origin', async () => {
  const { root, git, commit } = repo();
  const before = git('rev-parse', 'HEAD');
  commit({
    'apps/web/design-parity/screens.json': inventory({ 'new-game': { ...designed, route: '/\\outside.example/' } }),
  });
  const result = await gm(['design', 'changed', before, '--app'], { cwd: root });
  expect(result.code).not.toBe(0);
  expect(result.err.join('\n')).toContain('invalid app screen');
});

it('selects a screen when its source or implementation is renamed out of a declared path', async () => {
  const { root, git, commit } = repo();
  for (const [from, to] of [
    ['prototypes/approved.html', 'prototypes/elsewhere.html'],
    ['apps/web/src/components/glass/Glass.tsx', 'apps/web/src/routes/unrelated/Glass.tsx'],
  ]) {
    const before = git('rev-parse', 'HEAD');
    git('mv', from!, to!);
    commit({});
    expect((await gm(['design', 'changed', before, '--app'], { cwd: root })).out).toEqual(['app new-game']);
  }
});

it('reports a removed app inventory instead of silently selecting no screens', async () => {
  const { root, git, commit } = repo();
  const before = git('rev-parse', 'HEAD');
  git('rm', 'apps/web/design-parity/screens.json');
  commit({});
  const result = await gm(['design', 'changed', before, '--app'], { cwd: root });
  expect(result.code).toBe(1);
  expect(result.err.join('\n')).toContain('app screen inventory was removed');
});

it('ignores app changes made only on an advanced base branch', async () => {
  const { root, git, commit } = repo();
  git('switch', '-c', 'topic');
  commit({ 'docs/unrelated.md': 'topic' });
  git('switch', 'main');
  commit({ 'apps/web/src/routes/new/screen.ts': 'base-only' });
  git('switch', 'topic');
  const result = await gm(['design', 'changed', 'main', '--app'], { cwd: root });
  expect(result.code).toBe(0);
  expect(result.out).toEqual([]);
});

it('selects using the committed inventory even if the working copy was edited', async () => {
  const { root, git, commit } = repo();
  const before = git('rev-parse', 'HEAD');
  commit({ 'prototypes/approved.html': 'committed source change' });
  writeFileSync(join(root, 'apps/web/design-parity/screens.json'), inventory({}));
  const result = await gm(['design', 'changed', before, '--app'], { cwd: root });
  expect(result.code).toBe(0);
  expect(result.out).toEqual(['app new-game']);
});

it('does not silently ignore an unreadable committed inventory', async () => {
  const { root, git, commit } = repo();
  try {
    const before = git('rev-parse', 'HEAD');
    commit({ 'apps/web/src/routes/new/screen.ts': 'changed' });
    const blob = git('rev-parse', 'HEAD:apps/web/design-parity/screens.json');
    rmSync(join(root, '.git/objects', blob.slice(0, 2), blob.slice(2)));
    await expect(gm(['design', 'changed', before, '--app'], { cwd: root })).rejects.toThrow();
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
