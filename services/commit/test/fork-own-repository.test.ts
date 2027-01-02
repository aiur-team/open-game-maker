import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { LABELS } from '@ogm/game-repo-template';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { GameRepositoryRecords } from '../src/game-repository-record.js';
import { GitHubRequestError } from '../src/github-request.js';
import type { OperationContext, OwnRepositories } from '../src/ops/context.js';
import { hasPlaceForCopy } from '../src/ops/fork-game.js';
import { executeOperation } from '../src/ops/registry.js';
import { refused } from '../src/result.js';
import type { CommitOp, GameRepository, GitHubRequest } from '../src/types.js';
import { FixtureRepository } from './fixture-repository.js';

/*
 * A fork of a game that builds from a repository of its own (#4714): from the request to a private repository with the
 * original's history, where its maker changes a line of text; or a refusal that says why and makes nothing.
 */
type Files = Record<string, string>;
type Remote = { git: FixtureRepository; description: string | null; archived: boolean; actions: boolean };

const imported = (files: Files): Files => ({
  LICENSE: 'zlib, by A. Author',
  'ogm/gm.manifest.json': '{"inputs":{"actions":{"jump":{}}}}',
  'ogm/patches/pause.patch': '--- a\n+++ b\n',
  'ogm/source.json': '{"revision":"1"}',
  'ogm/vendor/core.json': '{"core":{}}',
  '.github/workflows/upstream.yml': 'on: push',
  ...files,
});
/** Each kind, its files, and the line of text its maker changes. */
const KINDS: [string, Files, string, boolean][] = [
  ['LÖVE', imported({ 'main.lua': 'title = "Original"' }), 'main.lua', true],
  ['Godot', imported({ 'project.godot': 'config/name="Original"' }), 'project.godot', true],
  ['GBA', imported({ 'src/main.c': '#define TITLE "Original"' }), 'src/main.c', true],
  ['archive', imported({ 'index.html': '<h1>Original</h1>' }), 'index.html', true],
  ['own build recipe', { '.ogm-build.json': '{}', 'index.html': '<h1>Original</h1>' }, 'index.html', true],
  [
    'own core',
    { 'vendor/core.json': '{}', 'package.json': '{}', 'CREDITS.md': 'Art by A. Maker', 'src/text.ts': 'Original' },
    'src/text.ts',
    false,
  ],
];

let data: string;
let remotes: Map<string, Remote>;
let calls: { route: string; repo: string }[];
beforeEach(() => {
  data = mkdtempSync(join(tmpdir(), 'fork-own-repository-'));
  remotes = new Map();
  calls = [];
});
afterEach(() => rmSync(data, { recursive: true, force: true }));

function add(name: string, description: string | null = null): Remote {
  const git = new FixtureRepository({ owner: 'studio', name });
  git.seed();
  const remote = { git, description, archived: false, actions: true };
  remotes.set(name, remote);
  return remote;
}

/** The account's GitHub: repositories by name, each with the git data of the fixture. */
const github: GitHubRequest = async <T>(route: string, parameters: Record<string, unknown> = {}) => {
  const name = String(parameters.repo ?? parameters.name);
  calls.push({ route, repo: name });
  const answer = (value: unknown) => ({ data: value as T });
  const view = (remote: Remote) => ({
    id: [...remotes.keys()].indexOf(remote.git.name) + 1,
    full_name: `studio/${remote.git.name}`,
    description: remote.description,
    private: true,
    fork: false,
    default_branch: 'main',
  });
  if (route === 'POST /orgs/{org}/repos') {
    if (remotes.has(name)) throw new GitHubRequestError('repository name already exists', 422);
    return answer(view(add(name, String(parameters.description))));
  }
  const remote = remotes.get(name);
  if (!remote) throw new GitHubRequestError('missing', 404);
  switch (route.replace('/repos/{owner}/{repo}', '')) {
    case 'GET ':
      return answer(view(remote));
    case 'PATCH ':
      remote.archived = parameters.archived === true;
      return answer(view(remote));
    case 'GET /actions/permissions':
      return answer({ enabled: remote.actions });
    case 'PUT /actions/permissions':
      remote.actions = parameters.enabled === true;
      return answer({});
    case 'GET /commits': {
      const history = [];
      for (let next: string | undefined = remote.git.head().sha; next !== undefined;) {
        const { sha, message, parents }: { sha: string; message: string; parents: string[] } = remote.git.commit(next);
        history.push({ sha, commit: { message } });
        next = parents[0];
      }
      return answer(history);
    }
    default:
      return remote.git.request<T>(route, parameters);
  }
};

async function commitFiles(git: FixtureRepository, files: Files, message: string): Promise<string> {
  const post = async (path: string, body: object) =>
    (await git.request<{ sha: string }>(`POST /repos/{owner}/{repo}/git/${path}`, { ...body })).data.sha;
  const head = git.head();
  const tree = await post('trees', {
    base_tree: head.tree,
    tree: Object.entries(files).map(([path, content]) => ({ path, mode: '100644', type: 'blob', content })),
  });
  const sha = await post('commits', { message, tree, parents: [head.sha], author: {} });
  await git.request('PATCH /repos/{owner}/{repo}/git/refs/{ref}', { ref: 'heads/main', sha });
  return sha;
}

async function world(files: Files, copyAllowed: boolean) {
  add('games');
  const original = add('original');
  original.actions = !('ogm/gm.manifest.json' in files);
  const first = await commitFiles(original.git, { 'README.md': 'First' }, 'First version');
  const sha = await commitFiles(original.git, { ...files, 'saves/slot.json': '{}' }, 'Release');
  await commitFiles(original.git, { 'later.txt': 'not released' }, 'Later');
  const at = (name: string, path: string, slug: string): GameRepository => ({
    ...{ owner: 'studio', name, visibility: 'private', path, slug },
  });
  const places = new Map([
    ['g_original', at('original', '', 'original')],
    ['g_fork', at('games', 'games/my-fork', 'my-fork')],
  ]);
  const copies: string[] = [];
  const own: OwnRepositories = {
    records: new GameRepositoryRecords(data),
    render: async () => Promise.reject(new Error('a fork needs no template')),
    copyHistory: async (from, to) => {
      copies.push(
        `${from.owner}/${from.name}@${from.sha} > ${to.owner}/${to.name} actions:${remotes.get(to.name)!.actions}`,
      );
      remotes.get(to.name)!.git.receive(remotes.get(from.name)!.git, from.sha);
      return { sha: from.sha };
    },
    wait: async () => {},
  };
  const context: OperationContext = {
    app: {
      forOwner: async () => ({ accountType: 'Organization', request: github }),
      identity: async () => ({ name: 'bot', email: 'bot@example.test' }),
    },
    gate: { evaluate: async () => ({ allowed: true, reasons: [] }) },
    repos: { resolve: async (gameId) => places.get(gameId)! },
    templates: { render: async () => ({ files: [], labels: [], requiredChecks: [] }) },
    ownRepositories: own,
    builderBotLogin: 'bot',
    platformIssueRepo: { owner: 'platform', name: 'bugs' },
  };
  const op: CommitOp = {
    ...{ kind: 'create_game', gameId: 'g_fork', slug: 'my-fork', templateRef: 'default', visibility: 'private' },
    from: { gameId: 'g_original', sha, ...(copyAllowed ? { copyAllowed: true } : {}) },
  };
  calls.length = 0;
  return { original, context, own, op, sha, first, copies, places, at };
}

const text = (git: FixtureRepository, path: string) => git.blobText(git.filesAt(git.head().sha).get(path) ?? '');
const writes = () => calls.filter(({ route }) => !route.startsWith('GET '));

describe('forking a game that has a repository of its own', () => {
  it.each(KINDS)('makes a private repository its maker can change: %s', async (_kind, files, line, terms) => {
    const { original, context, op, sha, first, copies, places, at } = await world(files, terms);
    const before = original.git.head().sha;
    const result = await executeOperation(op, context);
    const fork = remotes.get('my-fork')!;
    expect(result).toEqual({
      ok: true,
      sha: fork.git.head().sha,
      repository: { owner: 'studio', name: 'my-fork' },
    });
    expect(fork.description).toBe('Open Game Maker game g_fork');

    /* Every file of the release, licence, pins, inputs and patches included, but nobody's saves and nothing later. */
    expect([...fork.git.filesAt(fork.git.head().sha).keys()].sort()).toEqual(
      ['README.md', ...Object.keys(files)].sort(),
    );
    for (const [path, content] of Object.entries(files)) expect(text(fork.git, path)).toBe(content);
    /* On top of the original's own commits. */
    expect(fork.git.head()).toMatchObject({ parents: [sha], message: expect.stringContaining('Game-Id: g_fork') });
    expect(fork.git.commit(sha).parents).toEqual([first]);
    /* A workflow that is off in the original never runs in the copy, not even for the push. */
    expect(fork.actions).toBe(original.actions);
    expect(copies).toEqual([`studio/original@${sha} > studio/my-fork actions:${original.actions}`]);
    expect([...fork.git.labels].sort()).toEqual([...LABELS.map(({ name }) => name), 'game:my-fork'].sort());

    places.set('g_fork', at('my-fork', '', 'my-fork'));
    const changed = await executeOperation(
      { kind: 'fold_design', gameId: 'g_fork', base: fork.git.head().sha, files: [{ path: line, content: 'Mine' }] },
      context,
    );
    expect(changed).toMatchObject({ ok: true });
    expect(text(fork.git, line)).toBe('Mine');
    expect(original.git.head().sha).toBe(before);
    expect(text(original.git, line)).toBe(files[line]);
  });

  it.each([...KINDS.filter(([, , , terms]) => terms), ['no core of ours', { 'index.html': 'x' }, '', true] as const])(
    'refuses a game made elsewhere while no terms allow a copy: %s',
    async (_kind, files) => {
      const { context, op } = await world(files as Files, false);
      expect(await executeOperation(op, context)).toMatchObject({
        ok: false,
        verdict: { reasons: [{ code: 'rights', detail: expect.stringMatching(/author’s terms/u) }] },
      });
      expect(writes()).toEqual([]);
    },
  );

  it('answers a repeated fork with the same repository and commit', async () => {
    const { context, op, copies } = await world(KINDS[0]![1], true);
    const first = await executeOperation(op, context);
    expect(await executeOperation(op, context)).toEqual(first);
    rmSync(data, { recursive: true });
    expect(await executeOperation(op, context)).toEqual(first);
    expect(copies).toHaveLength(1);
    expect([...remotes.keys()]).toEqual(['games', 'original', 'my-fork']);
  });

  it('finishes the same repository after its history could not be copied', async () => {
    const { context, own, op } = await world(KINDS[0]![1], true);
    const { copyHistory } = own;
    own.copyHistory = async () => Promise.reject(new Error('connection lost'));
    await expect(executeOperation(op, context)).rejects.toThrow('connection lost');
    own.copyHistory = copyHistory;
    expect(await executeOperation(op, context)).toMatchObject({ ok: true, repository: { name: 'my-fork' } });
    expect([...remotes.keys()]).toEqual(['games', 'original', 'my-fork']);
  });

  it('archives the copy that the boundary refuses, and leaves its files off main', async () => {
    const { context, op } = await world(KINDS[0]![1], true);
    const verdict = refused('secret', 'a key');
    context.gate = { evaluate: async () => (verdict as { verdict: never }).verdict };
    expect(await executeOperation(op, context)).toEqual(verdict);
    const fork = remotes.get('my-fork')!;
    expect(fork.archived).toBe(true);
    expect(fork.git.filesAt(fork.git.head().sha).size).toBe(0);
  });

  it('says so when the studio may not make repositories', async () => {
    const { context, op } = await world(KINDS[0]![1], true);
    context.app.forOwner = async () => ({
      accountType: 'Organization',
      request: async (route, parameters) => {
        if (route === 'POST /orgs/{org}/repos') throw new GitHubRequestError('github request failed', 403);
        return github(route, parameters);
      },
    });
    expect(await executeOperation(op, context)).toMatchObject({
      ok: false,
      verdict: { reasons: [{ detail: expect.stringMatching(/studio can’t make a repository/u) }] },
    });
    expect([...remotes.keys()]).toEqual(['games', 'original']);
  });
});

it('tells before the copy whether it has a place (#5161)', async () => {
  const placeOf = async (files: Files, administers: boolean) => {
    const { context, sha } = await world(files, false);
    context.app.administers = async () => administers;
    return hasPlaceForCopy({ gameId: 'g_original', sha }, 'studio', context);
  };
  expect(await placeOf(KINDS[0]![1], true)).toBe(true);
  expect(await placeOf(KINDS[0]![1], false)).toBe(false);
  /* Without a core of its own it goes beside the other games. */
  expect(await placeOf({ 'index.html': '<h1>Original</h1>' }, false)).toBe(true);
});

it('starts from one commit when the copy may not have the history, and says why each time', async () => {
  const { context, own, op, sha } = await world(KINDS[0]![1], true);
  const found = [{ path: 'old.txt', commit: 'a'.repeat(40), sha256: 'b'.repeat(64), what: 'key' as const }];
  let asked: Parameters<OwnRepositories['copyHistory']>[2] | undefined;
  own.copyHistory = async (_from, to, alone) => {
    asked = alone;
    const files = Object.fromEntries(Object.entries({ 'README.md': 'First', ...KINDS[0]![1] }));
    const git = remotes.get(to.name)!.git;
    const before = git.head();
    const clean = await commitFiles(git, files, alone.message);
    await git.request('PATCH /repos/{owner}/{repo}/git/refs/{ref}', {
      ref: 'heads/main',
      sha: before.sha,
      force: true,
    });
    return { sha: clean, pastLeft: { why: 'found', found } };
  };
  const result = await executeOperation(op, context);
  expect(result).toMatchObject({ ok: true, pastLeft: { why: 'found', found } });
  expect(asked).toMatchObject({ without: ['saves/slot.json'], identity: { name: 'bot' } });
  const fork = remotes.get('my-fork')!;
  expect(fork.git.head()).toMatchObject({
    parents: [],
    message: expect.stringContaining(`Forked-From: g_original@${sha}`),
  });
  expect(text(fork.git, 'main.lua')).toBe('title = "Original"');
  expect(await executeOperation(op, context)).toEqual(result);
});
