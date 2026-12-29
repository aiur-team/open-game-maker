import { execFileSync, spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

const HOOK = fileURLToPath(new URL('../../.githooks/pre-push', import.meta.url));

let base: string;
let repo: string;

/* A hook of the machine or a variable of an outer git must not reach the test's repositories. */
const env = () => ({
  // eslint-disable-next-line no-restricted-properties -- the test's git needs the caller's PATH and nothing else
  PATH: process.env.PATH,
  HOME: base,
  GIT_CONFIG_NOSYSTEM: '1',
  ...{ GIT_AUTHOR_NAME: 'Test', GIT_AUTHOR_EMAIL: 'test@example.test' },
  ...{ GIT_COMMITTER_NAME: 'Test', GIT_COMMITTER_EMAIL: 'test@example.test' },
});
const git = (args: string[], cwd = repo) =>
  execFileSync('git', args, { cwd, env: env(), stdio: 'pipe', encoding: 'utf8' });
const push = (args: string[], cwd = repo) => {
  const { status, stderr } = spawnSync('git', ['push', ...args], { cwd, env: env(), encoding: 'utf8' });
  return { refused: status !== 0, text: stderr };
};
function commit(files: Record<string, string | Buffer>, message = 'change', cwd = repo) {
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(dirname(join(cwd, name)), { recursive: true });
    writeFileSync(join(cwd, name), text);
  }
  git(['add', '-A'], cwd);
  git(['commit', '-qm', message], cwd);
}
const list = (text: string) => writeFileSync(join(base, '.config/ogm/private-words.txt'), text);

beforeEach(() => {
  base = mkdtempSync(join(tmpdir(), 'ogm-private-words-'));
  repo = join(base, 'work');
  for (const remote of ['aiur-team/open-game-maker.git', 'someone/private-game.git'])
    execFileSync('git', ['init', '-q', '--bare', join(base, remote)]);
  execFileSync('git', ['init', '-q', '-b', 'main', repo]);
  mkdirSync(join(base, '.config/ogm'), { recursive: true });
  mkdirSync(join(repo, '.githooks'));
  copyFileSync(HOOK, join(repo, '.githooks/pre-push'));
  git(['config', 'core.hooksPath', '.githooks']);
  git(['remote', 'add', 'origin', join(base, 'aiur-team/open-game-maker.git')]);
  git(['remote', 'add', 'game', join(base, 'someone/private-game.git')]);
  commit({ 'old.txt': 'The Quibbleton Saga was named here before the list.\n' });
  git(['push', '-q', 'origin', 'main']);
  list('# invented names\n\nQuibbleton Saga\nzorblax\n');
});
afterEach(() => rmSync(base, { recursive: true, force: true }));

describe('pre-push check for private words', () => {
  it('names the file and the line, and never the word', () => {
    commit({ 'src/a.txt': 'one\ntwo\nthe quibbleton_saga map\n' });
    const { refused, text } = push(['origin', 'HEAD:refs/heads/work']);
    expect(refused).toBe(true);
    expect(text).toContain('src/a.txt:3');
    expect(text).not.toMatch(/quibbleton|zorblax/iu);
    expect(text).not.toContain('no-verify');
    expect(git(['ls-remote', 'origin', 'refs/heads/work'])).toBe('');
  });

  it.each(['quibbleton-saga', 'QUIBBLETON  SAGA', 'QuibbletonSaga', 'xZorblax2'])('finds the spelling %s', (word) => {
    commit({ 'a.txt': `${word}\n` });
    expect(push(['origin', 'HEAD:refs/heads/work']).refused).toBe(true);
  });

  it('finds a new file name, also of a binary or a renamed file, and masks it', () => {
    commit({ 'art/zorblax.png': Buffer.from([0, 1, 2]) });
    const added = push(['origin', 'HEAD:refs/heads/work']);
    expect(added.text).toContain('art/***.png');
    expect(added.text).not.toMatch(/zorblax/iu);
    git(['reset', '-q', '--hard', 'origin/main']);
    renameSync(join(repo, 'old.txt'), join(repo, 'zorblax.txt'));
    commit({});
    expect(push(['origin', 'HEAD:refs/heads/work']).refused).toBe(true);
  });

  it('finds a branch name, a tag message and a commit message', () => {
    commit({ 'a.txt': 'fine\n' });
    expect(push(['origin', 'HEAD:refs/heads/fix/zorblax-map']).text).toContain('the name of the branch or tag');
    git(['tag', '-a', 'v1', '-m', 'for zorblax']);
    expect(push(['origin', 'v1']).text).toContain('the message of the tag');
    commit({ 'b.txt': 'fine\n' }, 'Subject\n\nTried on Zorblax');
    expect(push(['origin', 'HEAD:refs/heads/work']).text).toMatch(/commit [0-9a-f]{10}, line 3 of its message/u);
  });

  /* What was public for a minute stays public: a later commit that removes the word does not take it back. */
  it('finds a phrase that runs over the end of a line', () => {
    commit({ 'a.txt': 'one\nabout Quibbleton\nSaga\n' }, 'Subject\n\nLike quibbleton\nsaga');
    const { text } = push(['origin', 'HEAD:refs/heads/work']);
    expect(text).toContain('a.txt:2');
    expect(text).toContain('line 3 of its message');
  });

  /* Masking the short entry first would print the rest of the long one. */
  it('masks overlapping entries and escaped file names in full', () => {
    list('zorb\nzorb lax\nzorblaxium\nquibbleton\nquibbleton saga\n');
    commit({ 'zorblaxium-saga.txt': 'zorb\n', 'quibbleton\tsaga.txt': 'zorb\n' });
    expect(push(['origin', 'HEAD:refs/heads/work']).text).not.toMatch(/zorb|lax|ium|quibble/iu);
  });

  it('looks at every new commit, not only at the last state', () => {
    commit({ 'a.txt': 'zorblax\n' });
    commit({ 'a.txt': 'clean\n' });
    expect(push(['origin', 'HEAD:refs/heads/work']).text).toContain('a.txt:1');
  });

  it('counts lines right in later hunks and is not misled by text that looks like a diff', () => {
    const lines = Array.from({ length: 40 }, (_, index) => `line ${index}`);
    commit({ 'a.txt': `${lines.join('\n')}\n` });
    git(['push', '-q', 'origin', 'HEAD:refs/heads/work']);
    lines[2] = '++ b/other.txt';
    lines[3] = '@@ -1 +900 @@';
    lines[30] = 'zorblax';
    commit({ 'a.txt': lines.join('\n') });
    expect(push(['origin', 'HEAD:refs/heads/work']).text).toContain('a.txt:31');
  });

  it('looks into files that git attributes hide from a diff', () => {
    commit({ '.gitattributes': '*.lock -diff\n', 'a.lock': 'zorblax\n' });
    expect(push(['origin', 'HEAD:refs/heads/work']).text).toContain('a.lock:1');
  });

  it('finds a word that only the merge itself brings in', () => {
    commit({ 'a.txt': 'base\n' });
    git(['checkout', '-qb', 'side', 'HEAD']);
    commit({ 'a.txt': 'side\n' });
    git(['checkout', '-q', 'main']);
    commit({ 'a.txt': 'main\n' });
    spawnSync('git', ['merge', 'side'], { cwd: repo, env: env() });
    commit({ 'a.txt': 'both\nzorblax\n' }, 'merge');
    expect(push(['origin', 'HEAD:refs/heads/work']).text).toContain('a.txt:2');
  });
});

describe('where the pre-push check applies', () => {
  it('lets through old lines, removed lines, and the deletion of a branch that has the word', () => {
    list('');
    commit({ 'a.txt': 'zorblax\n' });
    git(['push', '-q', 'origin', 'HEAD:refs/heads/zorblax']);
    list('zorblax\nquibbleton saga\n');
    commit({ 'a.txt': 'clean\n', 'old.txt': 'The Quibbleton Saga was named here before the list.\nmore\n' });
    expect(push(['origin', 'HEAD:refs/heads/work']).refused).toBe(false);
    expect(push(['origin', '--delete', 'zorblax']).refused).toBe(false);
  });

  /* A commit that a private remote has is not public yet. */
  it('leaves private remotes alone and does not take their commits for published', () => {
    commit({ 'a.txt': 'zorblax\n' });
    expect(push(['game', 'main']).refused).toBe(false);
    git(['fetch', '-q', 'game']);
    expect(push(['origin', 'HEAD:refs/heads/work']).refused).toBe(true);
    expect(push([join(base, 'aiur-team/open-game-maker.git'), 'HEAD:refs/heads/work']).refused).toBe(true);
  });

  it('covers a fork, a root commit, and a git set up in its own way', () => {
    const fork = join(base, 'somebody/open-game-maker');
    execFileSync('git', ['init', '-q', '--bare', fork]);
    const odd = { 'log.showRoot': 'false', 'log.showSignature': 'true', 'color.ui': 'always', 'diff.noprefix': 'true' };
    for (const [name, value] of Object.entries({ ...odd, 'diff.external': 'true', 'diff.renames': 'false' }))
      git(['config', name, value]);
    git(['checkout', '-q', '--orphan', 'fresh']);
    commit({ 'a.txt': 'fine\nzorblax\n' });
    expect(push([fork, 'fresh']).text).toContain('a.txt:2');
  });

  /* A check that breaks has checked nothing. */
  it('refuses when it cannot read the list or the commits', () => {
    const hook = (sha: string) =>
      spawnSync(HOOK, ['origin', 'https://example.test/aiur-team/open-game-maker.git'], {
        ...{ cwd: repo, env: env(), encoding: 'utf8', input: `refs/heads/a ${sha} refs/heads/a ${'0'.repeat(40)}\n` },
      }).status;
    expect(hook(git(['rev-parse', 'HEAD']).trim())).toBe(0);
    expect(hook('1'.repeat(40))).toBe(1);
    rmSync(join(base, '.config/ogm/private-words.txt'));
    mkdirSync(join(base, '.config/ogm/private-words.txt'));
    expect(hook(git(['rev-parse', 'HEAD']).trim())).toBe(1);
  });
  it('covers a worktree', () => {
    const tree = join(base, 'tree');
    commit({ 'keep.txt': 'fine\n' });
    git(['worktree', 'add', '-q', '-b', 'tree', tree]);
    commit({ 'a.txt': 'zorblax\n' }, 'change', tree);
    expect(push(['origin', 'tree'], tree).text).toContain('a.txt:1');
  });

  it('says once that the machine has no list, and lets the push through', () => {
    rmSync(join(base, '.config/ogm/private-words.txt'));
    commit({ 'a.txt': 'zorblax\n' });
    const { refused, text } = push(['origin', 'HEAD:refs/heads/one', 'HEAD:refs/heads/two']);
    expect(refused).toBe(false);
    expect(text.match(/private-words\.txt/gu)).toHaveLength(1);
  });
});
