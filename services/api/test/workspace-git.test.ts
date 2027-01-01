import { execFileSync } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, readFileSync, utimesSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

import { beforeEach, expect, it, vi } from 'vitest';

import { testTempDir } from '../../../scripts/test/temp-directories.js';
import { sameAsHead } from '../src/app/workspace-git.js';
import { ensureCommit } from '../src/operator/ensure-commit.js';
import { plannerBaseVerifier } from '../src/previews/planner-base.js';
import { listTracks, readTrack, reviewCheckout } from '../src/review-rounds/tracks.js';
import { readScenerySource } from '../src/scenery/source.js';

const options = { timeout: 15_000 };
const track = { id: 'art', category: 'art', phases: [{ id: 'mock', ticket: '42', template: 'mock' }] };
const missing = 'a'.repeat(40);
const scenery = 'games/castle/scenery.json';
const decisions = 'games/castle/docs/decisions.json';

let remote: string;
let checkout: string;
let ran: string;

const gitIn = (root: string, ...args: string[]) =>
  execFileSync('git', ['-C', root, '-c', 'user.name=Test', '-c', 'user.email=test@example.test', ...args], {
    encoding: 'utf8',
  }).trim();
const git = (...args: string[]) => gitIn(checkout, ...args);

function write(root: string, path: string, content: unknown) {
  mkdirSync(dirname(join(root, path)), { recursive: true });
  writeFileSync(join(root, path), typeof content === 'string' ? content : JSON.stringify(content));
}

/** A checkout whose own settings name a program for everything that git can be told to start one for. */
beforeEach(() => {
  remote = testTempDir('workspace-git-remote-');
  checkout = testTempDir('workspace-git-');
  const programs = testTempDir('workspace-git-programs-');
  ran = join(programs, 'ran');
  gitIn(remote, 'init', '--quiet', '-b', 'main');
  write(remote, 'games/castle/review/tracks/art.json', track);
  write(remote, 'games/castle/assets.lock.json', { version: 1, family: 'any', pov: 'iso', assets: [] });
  const camera = { position: [8, 8, 8], target: [0, 0, 0], zoom: 1 };
  write(remote, scenery, { version: 1, items: [], terrain: [], lighting: 'warm-forest', camera });
  write(remote, decisions, '[]\n');
  gitIn(remote, 'add', '--all');
  gitIn(remote, 'commit', '--quiet', '-m', 'first');
  gitIn(checkout, 'clone', '--quiet', remote, '.');
  git('checkout', '--quiet', '-b', 'aiur/42');
  // A commit that says it is signed, so that git has a signature to check when it is told to.
  const signed = git('cat-file', 'commit', 'HEAD').replace(
    /^(committer .*)$/mu,
    '$1\ngpgsig -----BEGIN PGP SIGNATURE-----\n \n x\n -----END PGP SIGNATURE-----',
  );
  write(programs, 'commit', `${signed}\n`);
  git('update-ref', 'HEAD', git('hash-object', '-t', 'commit', '-w', join(programs, 'commit')));

  const program = (name: string) => {
    const path = join(programs, name);
    writeFileSync(path, `#!/bin/sh\necho ${name} >> '${ran}'\nexit 1\n`, { mode: 0o700 });
    return path;
  };
  for (const [key, name] of [
    ['core.fsmonitor', 'fsmonitor'],
    ['core.sshCommand', 'ssh'],
    ['core.pager', 'pager'],
    ['diff.external', 'external-diff'],
    ['diff.own.textconv', 'textconv'],
    ['filter.own.clean', 'filter'],
    ['gpg.program', 'signature'],
    ['credential.helper', 'credential'],
    ['remote.origin.uploadpack', 'upload-pack'],
  ] as const)
    git('config', key, program(name));
  git('config', 'log.showSignature', 'true');
  git('config', 'core.hooksPath', join(programs, 'hooks'));
  mkdirSync(join(programs, 'hooks'));
  program('hooks/reference-transaction');
  appendFileSync(join(checkout, '.git/info/attributes'), '* diff=own filter=own\n');
  // Git looks at a file again when its time is another one than it noted.
  for (const path of [scenery, decisions]) utimesSync(join(checkout, path), 1, 1);
});

const nothingRan = () => expect(existsSync(ran) ? readFileSync(ran, 'utf8') : '').toBe('');

it('has settings that a plain git command does follow', () => {
  const plain = (...args: string[]) => {
    try {
      git(...args);
    } catch {
      /* The programs fail. */
    }
  };
  plain('status');
  plain('log', '-1', '--format=%cI');
  plain('fetch');
  const names = readFileSync(ran, 'utf8').split('\n');
  expect(names).toEqual(expect.arrayContaining(['fsmonitor', 'filter', 'signature', 'upload-pack']));
});

it('reads tracks, scenes and the planner checkpoint without starting a program of the checkout', async () => {
  const sha = git('rev-parse', 'HEAD');
  expect(await reviewCheckout(checkout, '42', 'owner/repo')).toBe(checkout);
  expect(await listTracks(checkout, 'games/castle')).toMatchObject([{ id: 'art' }]);
  expect((await readScenerySource(checkout, 'games/castle', true, 'HEAD')).commit).toBe(sha);
  // The date of the commit, not of the file: the scene counts as unchanged.
  const { updatedAt } = await readScenerySource(checkout, 'games/castle');
  expect(updatedAt).toBe(new Date(git('log', '-1', '--no-show-signature', '--format=%cI')).toISOString());
  const answer = vi.fn<typeof fetch>().mockResolvedValue(new Response('', { status: 404 }));
  await plannerBaseVerifier('token', answer)('owner/game', checkout, 'castle', { branch: 'aiur/42', sha }, []);
  expect(answer).toHaveBeenCalledOnce(); // it got past the checks of the checkout
  nothingRan();
});

it('fetches a pushed commit without the settings of the checkout, and moves no ref there', async () => {
  write(remote, 'games/castle/review/tracks/art.json', { ...track, category: 'sound' });
  gitIn(remote, 'commit', '--quiet', '-am', 'second');
  const pushed = gitIn(remote, 'rev-parse', 'HEAD');
  const refs = git('for-each-ref');
  expect((await readTrack(checkout, 'games/castle', pushed, 'art')).category).toBe('sound');
  await expect(ensureCommit(checkout, missing)).rejects.toMatchObject({ status: 409 });
  expect(git('for-each-ref')).toBe(refs);
  nothingRan();
});

it('does not ask the remote of the checkout for an object it lacks', async () => {
  git('remote', 'set-url', 'origin', 'git@github.com:example/game.git');
  git('config', 'core.repositoryFormatVersion', '1');
  git('config', 'extensions.partialClone', 'origin');
  git('config', 'remote.origin.promisor', 'true');
  vi.stubEnv('GIT_ALLOW_PROTOCOL', 'file'); // our own fetch stays off the network
  await expect(ensureCommit(checkout, missing)).rejects.toMatchObject({ status: 409 });
  vi.unstubAllEnvs();
  nothingRan();
});

it('tells a changed, a new and a missing file from the one of HEAD', async () => {
  expect(await sameAsHead(checkout, decisions, options)).toBe(true);
  expect(await sameAsHead(checkout, 'games/castle/design/decisions.json', options)).toBe(true);
  write(checkout, 'games/castle/design/decisions.json', '[]\n');
  expect(await sameAsHead(checkout, 'games/castle/design/decisions.json', options)).toBe(false);
  write(checkout, decisions, '[{}]\n');
  expect(await sameAsHead(checkout, decisions, options)).toBe(false);
  execFileSync('rm', [join(checkout, decisions)]);
  expect(await sameAsHead(checkout, decisions, options)).toBe(false);
  nothingRan();
});
