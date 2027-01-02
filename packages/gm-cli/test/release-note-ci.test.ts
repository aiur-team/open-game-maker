import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { env as hostEnv } from 'node:process';

import { renderInstanceTemplate } from '@ogm/game-repo-template';
import { expect, it } from 'vitest';
import { parse } from 'yaml';

import { tempDir } from './helpers.js';

const workflow = parse(
  renderInstanceTemplate().files.find(({ path }) => path === '.github/workflows/ci.yml')!.content,
) as { jobs: Record<string, { name: string; if?: string; steps: { name?: string; run?: string }[] }> };
const job = workflow.jobs.release_notes!;
const note = (text: string) => JSON.stringify({ impact: 'minor', kind: 'change', text });

/** A games pull request with these files, opened before main moved on, checked by the template's own step. */
function check(files: Record<string, string>, { branch = 'aiur/12', guard = true } = {}) {
  const root = tempDir('release-note-ci-');
  const git = (...args: string[]) =>
    execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t.test', ...args], { cwd: root, encoding: 'utf8' });
  const commit = (changed: Record<string, string>) => {
    for (const [path, content] of Object.entries(changed)) {
      mkdirSync(dirname(join(root, path)), { recursive: true });
      writeFileSync(join(root, path), content);
    }
    git('add', '-A');
    git('commit', '-qm', 'change');
    return git('rev-parse', 'HEAD').trim();
  };
  git('init', '-q', '-b', 'main');
  writeFileSync(join(root, '.git/info/exclude'), 'node_modules/\n');
  commit({ 'games/kart/gm.manifest.json': '{}', 'games/kart/src/main.ts': '1', 'games/blobs/src/main.ts': '1' });
  git('checkout', '-qb', 'pr');
  const head = commit(files);
  git('checkout', '-q', 'main');
  const base = commit({ 'games/blobs/src/main.ts': 'another pull request, merged without this one' });
  if (guard) {
    const real = new URL('../dist/release-note-guard-helper.js', import.meta.url).href;
    mkdirSync(join(root, 'node_modules/@ogm/gm-cli/dist'), { recursive: true });
    writeFileSync(join(root, 'node_modules/@ogm/gm-cli/package.json'), '{"type":"module"}');
    writeFileSync(join(root, 'node_modules/@ogm/gm-cli/dist/release-note-guard-helper.js'), `import '${real}';`);
  }
  const script = job.steps.find(({ name }) => name === 'Check release notes')!.run!;
  const env = { ...hostEnv, PR_BASE: base, PR_HEAD: head, PR_BRANCH: branch };
  const result = spawnSync('bash', ['-e', '-c', script], { cwd: root, env, encoding: 'utf8' });
  return { code: result.status, out: result.stdout + result.stderr };
}

it('is a check of its own on every pull request', () => {
  expect(job).toMatchObject({ name: 'ogm/release-notes', if: "github.event_name == 'pull_request'" });
});

it('is red for a game change without a note, and names the file to add', () => {
  const { code, out } = check({ 'games/kart/src/main.ts': '2' });
  expect(code).toBe(3);
  expect(out).toContain('::error::Add or update games/kart/release-notes/12.json');
  expect(out).not.toContain('games/blobs');
});

it('is red for a note that is too long, and names the file and the limit', () => {
  const { code, out } = check({
    'games/kart/src/main.ts': '2',
    'games/kart/release-notes/12.json': note('a'.repeat(241)),
  });
  expect(code).toBe(3);
  expect(out).toContain('::error::Invalid release note: games/kart/release-notes/12.json');
  expect(out).toContain('241 characters, the limit is 240');
});

it.each(['12.json', '12-2.json'])('is green with the valid note %s', (name) => {
  expect(check({ 'games/kart/src/main.ts': '2', [`games/kart/release-notes/${name}`]: note('Faster karts') })).toEqual({
    code: 0,
    out: '',
  });
});

it('is green when no game changes', () => {
  expect(check({ 'docs/notes.md': 'text' })).toEqual({ code: 0, out: '' });
});

it('is red, not green, when the check itself is missing', () => {
  const { code, out } = check({ 'docs/notes.md': 'text' }, { guard: false });
  expect(code).toBe(1);
  expect(out).toContain('Release note check unavailable');
});
