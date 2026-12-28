import { spawnSync } from 'node:child_process';
import { chmodSync, copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

const SOURCE = fileURLToPath(new URL('../../ops/gh-guard/', import.meta.url));
let home: string;

/* The stand-in answers for the visibility, and otherwise repeats what reached it and ends with 7. */
const REAL = `#!/bin/sh
if [ "$1 $2" = "repo view" ]; then
  echo "$*" >> "$HOME/asked"
  case "$3" in some/private*) echo PRIVATE ;; some/gone) exit 1 ;; *) echo PUBLIC ;; esac
  exit
fi
printf '[%s]' "$@"
for last; do :; done
case "$last" in -) cat ;; /dev/fd/*|*/gh-*) cat "$last" ;; esac
echo problem >&2
exit 7
`;

beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'ogm-gh-'));
  for (const dir of ['bin', 'lib/ogm-gh', 'real', '.config/ogm']) mkdirSync(join(home, dir), { recursive: true });
  copyFileSync(join(SOURCE, 'gh'), join(home, 'bin/gh'));
  copyFileSync(join(SOURCE, 'check.mjs'), join(home, 'lib/ogm-gh/check.mjs'));
  writeFileSync(join(home, 'real/gh'), REAL);
  chmodSync(join(home, 'real/gh'), 0o755);
  writeFileSync(join(home, '.config/ogm/private-words.txt'), '# invented\nQuibbleton Saga\nzorblax\n');
});
afterEach(() => rmSync(home, { recursive: true, force: true }));

function gh(args: string[], input = '', more: Record<string, string> = {}) {
  // eslint-disable-next-line no-restricted-properties -- the wrapper needs node and sh from the caller's PATH
  const PATH = `${join(home, 'bin')}:${join(home, 'real')}:${process.env.PATH}`;
  return spawnSync('gh', args, { cwd: home, env: { HOME: home, PATH, ...more }, encoding: 'utf8', input });
}
const passes = (args: string[], input = '') => {
  const { status, stdout, stderr } = gh(args, input);
  expect({ status, stderr }).toEqual({ status: 7, stderr: 'problem\n' });
  expect(stdout).toBe(args.map((arg) => `[${arg}]`).join('') + input);
};
const refuses = (args: string[], input = '') => {
  const { status, stdout, stderr } = gh(args, input);
  expect({ status, stdout }).toEqual({ status: 1, stdout: '' });
  expect(stderr).toContain('***');
  expect(stderr).not.toMatch(/quibbleton|zorblax/iu);
  return stderr;
};
const file = (text: string, name = 'body.md') => {
  writeFileSync(join(home, name), text);
  return name;
};

describe('gh with private words', () => {
  it('refuses them in every text of a write to a public repository', () => {
    refuses(['pr', 'create', '--title', 'The quibbleton_saga map', '--body', 'x']);
    refuses(['pr', 'review', '5', '--comment', '-b', 'zorblax']);
    refuses(['issue', 'comment', '5', '--body=Zorblax', '-R', 'some/public']);
    refuses(['issue', '-R', 'some/public', 'edit', '5', '-t', 'zorblax']);
    expect(refuses(['issue', 'create', '-t', 'x', '--body-file', file('one\ntwo zorblax\n')])).toContain(
      'line 2: two ***',
    );
    refuses(['pr', 'edit', '5', `-F${file('zorblax')}`]);
    refuses(['pr', 'create', '-t', 'x', '-F', '-'], 'zorblax\n');
  });

  it('knows the other ways to write the same call', () => {
    refuses(['-R', 'some/public', 'issue', 'create', '-t', 'zorblax']);
    refuses(['pr', 'review', '5', '-cF', file('zorblax')]);
    refuses(['pr', 'review', '5', '-rF', file('zorblax')]);
    refuses(['pr', 'merge', '5', '-sdF', '-'], 'zorblax');
    refuses(['pr', 'create', '--title=zorblax', '--body=zorblax']);
    refuses(['issue', 'create', '-tzorblax', '-bzorblax']);
    refuses(['pr', 'create', '-t', 'x', '--body-file', '/dev/stdin'], 'zorblax');
    refuses(['pr', 'merge', '5', '--body', 'zorblax']);
    refuses(['api', 'repos/some/public/issues', '-if', 'title=zorblax']);
    refuses(['api', 'repos/some/public/issues', '--input', file('{"title":"\\u007aorblax"}')]);
  });

  it('refuses them in an API call that writes', () => {
    refuses(['api', 'repos/some/public/issues', '-f', 'title=zorblax']);
    refuses(['api', '-XPATCH', '/repos/some/public/pulls/5', '-F', `body=@${file('zorblax')}`]);
    refuses(['api', 'repos/some/public/issues', '--input', '-'], '{"body":"quibbleton\\nsaga"}');
    refuses(['api', 'graphql', '-f', 'query=mutation { addComment(body: "zorblax") }']);
  });

  /* Scripts read gh's output and exit code, so a call that may go on has to look as if nothing stood before it. */
  it('hands on everything else with its input, output and exit code', () => {
    passes(['pr', 'create', '--title', 'two  words', '--body', '']);
    passes(['pr', 'create', '-t', 'x', '-F', '-'], 'clean "text"\n');
    passes(['issue', 'create', '-t', 'x', '-b', '-']);
    passes(['pr', 'list', '--search', 'zorblax', '--label', 'review']);
    passes(['api', 'graphql', '-F', `query=@${file('{ search(query: "x") }')}`, '-f', 'word=zorblax']);
    passes(['api', 'search/issues', '-X', 'GET', '-f', 'q=zorblax']);
    passes(['api', 'graphql', '-f', 'query={ search(query: "zorblax") }']);
    passes(['--version']);
    expect(() => readFileSync(join(home, 'asked'))).toThrow();
  });

  /* A pipe can be read only once; gh would post an empty text after the check. */
  it('hands on a text that comes through a pipe', () => {
    const PATH = `${join(home, 'bin')}:${join(home, 'real')}:/usr/bin:/bin:${dirname(process.execPath)}`;
    const run = (text: string) =>
      spawnSync('bash', ['-c', `gh pr create -t x --body-file <(echo ${text})`], {
        env: { HOME: home, PATH },
        encoding: 'utf8',
      });
    expect(run('clean').stdout).toMatch(/clean\n$/u);
    expect(run('zorblax')).toMatchObject({ status: 1, stdout: '' });
  });

  it('asks about the repository that the call goes to', () => {
    const asks = (args: string[], more = {}) => {
      rmSync(join(home, 'asked'), { force: true });
      const { status } = gh([...args, 'zorblax'], '', more);
      const asked = spawnSync('cat', [join(home, 'asked')], { encoding: 'utf8' }).stdout;
      return `${status} ${asked.split(' ')[2] ?? 'nobody'}`;
    };
    const here = { GH_REPO: 'some/private' };
    expect(asks(['pr', 'comment', '5', '-b'], here)).toBe('7 some/private');
    expect(asks(['api', 'repos/{owner}/{repo}/issues', '-f'], here)).toBe('7 some/private');
    expect(asks(['api', 'https://api.github.com/repos/some/public/issues', '-f'], here)).toBe('1 some/public');
    expect(asks(['pr', 'comment', 'http://github.com/some/public/pull/5', '-b'], here)).toBe('1 some/public');
    expect(asks(['pr', 'comment', '5', '-b'])).toBe('1 --json');
    expect(asks(['api', 'gists', '-f'], here)).toBe('1 nobody');
    expect(asks(['api', 'repos/some/{repo}/issues', '-f'], here)).toBe('1 nobody');
  });
});

describe('gh when there is nothing to check', () => {
  it('is not misled by the variables of the caller', () => {
    expect(
      gh(['api', 'repos/some/public/issues', '-f', 'title=zorblax'], '', { gg_method: 'GET', graphql: '1' }).status,
    ).toBe(1);
  });

  it('lets a private repository have its name, and takes an unknown one for public', () => {
    passes(['issue', 'create', '-R', 'some/private-zorblax', '-t', 'zorblax']);
    passes(['pr', 'comment', 'https://github.com/some/private/pull/5', '-b', 'zorblax']);
    passes(['api', 'repos/some/private/issues', '-f', 'title=zorblax']);
    refuses(['issue', 'create', '-R', 'some/gone', '-t', 'zorblax']);
    /* A link in the text is not where the call goes. */
    refuses(['pr', 'comment', '5', '-b', 'https://github.com/some/private/zorblax']);
  });

  it('does not mind a path that has the word when the text does not', () => {
    passes(['pr', 'create', '-t', 'x', '--body-file', file('clean', 'zorblax.md')]);
  });

  it('still reads when the check is broken, and does not write', () => {
    rmSync(join(home, 'lib'), { recursive: true });
    passes(['pr', 'view', '5']);
    passes(['api', 'repos/some/public']);
    expect(gh(['pr', 'create', '-t', 'x']).status).toBe(1);
  });

  it('writes on a machine without a list', () => {
    rmSync(join(home, '.config'), { recursive: true });
    passes(['pr', 'create', '-t', 'zorblax']);
  });
});
