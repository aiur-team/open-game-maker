import type { CommitOp } from '@ogm/contracts';
import { describe, expect, it } from 'vitest';
import { parse, stringify } from 'yaml';

import { GitHubRequestError } from '../src/github-request.js';
import { createGame } from '../src/ops/create-game.js';
import type { OperationContext } from '../src/ops/context.js';
import { foldDesign } from '../src/ops/fold-design.js';
import type { GameRepository, GitHubRequest } from '../src/types.js';
import { FixtureRepository } from './fixture-repository.js';

/*
 * A fork of each kind of game (#4702): from the request to a copy its maker can change and build again, or a refusal
 * that says why and writes nothing.
 */
const FORK = { gameId: 'g_fork', slug: 'my-fork' } as const;
const importer = { dependencies: { left: { specifier: '^1.0.0', version: '1.2.0' } } };
const lockfile = stringify({
  lockfileVersion: '9.0',
  importers: { '.': {}, 'games/original': importer },
  packages: { 'left@1.2.0': {} },
  snapshots: { 'left@1.2.0': {} },
});
const manifest = (dependencies: object) =>
  JSON.stringify({ name: '@game/original', scripts: { build: 'vite build' }, dependencies });

type Files = Record<string, string>;

/** The fixture's GitHub, which also answers the contents route a fork reads the lockfile and manifests through. */
const githubOf =
  (repository: FixtureRepository): GitHubRequest =>
  async <T>(route: string, parameters: Record<string, unknown> = {}) => {
    if (route !== 'GET /repos/{owner}/{repo}/contents/{path}') return repository.request<T>(route, parameters);
    const sha = repository.filesAt(String(parameters.ref)).get(String(parameters.path));
    if (sha === undefined) throw new GitHubRequestError('Not Found', 404);
    const content = Buffer.from(repository.blobText(sha)).toString('base64');
    return { data: { encoding: 'base64', content } as T };
  };

async function commitFiles(repository: FixtureRepository, files: Files): Promise<string> {
  const post = async (path: string, body: object) =>
    (await repository.request<{ sha: string }>(`POST /repos/{owner}/{repo}/git/${path}`, { ...body })).data.sha;
  const head = repository.head();
  const tree = await post('trees', {
    base_tree: head.tree,
    tree: Object.entries(files).map(([path, content]) => ({ path, mode: '100644', type: 'blob', content })),
  });
  const sha = await post('commits', { message: 'source', tree, parents: [head.sha], author: {} });
  await repository.request('PATCH /repos/{owner}/{repo}/git/refs/{ref}', { ref: 'heads/main', sha });
  return sha;
}

async function world(options: { files: Files; own?: boolean; visibility?: GameRepository['visibility'] }) {
  const instance = new FixtureRepository();
  instance.seed();
  const own = new FixtureRepository();
  own.seed();
  const original: GameRepository = {
    owner: options.own ? 'maker' : instance.owner,
    name: options.own ? 'original' : instance.name,
    visibility: options.visibility ?? 'private',
    path: options.own ? '' : 'games/original',
    slug: 'original',
  };
  const fork: GameRepository = {
    owner: instance.owner,
    name: instance.name,
    visibility: options.visibility === undefined ? 'private' : 'public',
    path: `games/${FORK.slug}`,
    slug: FORK.slug,
  };
  const source = options.own ? own : instance;
  const sha = await commitFiles(source, options.files);
  source.calls.length = 0;
  const context: OperationContext = {
    app: {
      forOwner: async (owner) => ({
        accountType: 'User',
        request: githubOf(owner === 'maker' ? own : instance),
      }),
      identity: async () => ({ name: 'bot', email: 'bot@example.test' }),
    },
    gate: { evaluate: async () => ({ allowed: true, reasons: [] }) },
    repos: { resolve: async (gameId) => (gameId === FORK.gameId ? fork : original) },
    templates: { render: async () => ({ files: [], labels: [], requiredChecks: [] }) },
    builderBotLogin: 'bot',
    platformIssueRepo: { owner: 'platform', name: 'bugs' },
  };
  const op: Extract<CommitOp, { kind: 'create_game' }> = {
    kind: 'create_game',
    ...FORK,
    templateRef: 'default',
    visibility: 'private',
    from: { gameId: 'g_original', sha },
  };
  return { instance, source, context, op, sha };
}

/** Changes a line of text in the copy the way the editor does, and reads both games back from main. */
async function changeText({ instance, context }: Awaited<ReturnType<typeof world>>, file: string) {
  const changed = await foldDesign(
    { kind: 'fold_design', gameId: FORK.gameId, base: instance.head().sha, files: [{ path: file, content: 'Mine' }] },
    context,
  );
  expect(changed.ok).toBe(true);
  return textAt(instance, `games/${FORK.slug}/${file}`);
}

function textAt(repository: FixtureRepository, path: string): string {
  return repository.blobText(repository.filesAt(repository.head().sha).get(path) ?? '');
}

describe('forking each kind of game', () => {
  it('copies a game of the shared repository with what it needs to build again', async () => {
    const setup = await world({
      files: {
        'games/original/package.json': manifest({ left: '0.9.0' }),
        'games/original/title.txt': 'Original',
        'games/original/CREDITS.md': 'Art by A. Maker, CC-BY 4.0',
        'games/original/LICENSE': 'MIT',
      },
    });
    const { instance, context, op } = setup;
    /* Main has moved the original to a newer dependency since the release that is copied. */
    await commitFiles(instance, {
      'pnpm-lock.yaml': lockfile,
      'games/original/package.json': manifest({ left: '^1.0.0' }),
      'games/original/title.txt': 'Newer',
    });

    expect(await createGame(op, context)).toMatchObject({ ok: true });
    const locked = parse(textAt(instance, 'pnpm-lock.yaml')) as { importers: Record<string, unknown> };
    expect(locked.importers).toEqual({ '.': {}, 'games/original': importer, 'games/my-fork': importer });
    expect(JSON.parse(textAt(instance, 'games/my-fork/package.json'))).toEqual({
      name: '@game/my-fork',
      scripts: { build: 'vite build' },
      dependencies: { left: '^1.0.0' },
    });
    expect(textAt(instance, 'games/my-fork/title.txt')).toBe('Original');
    expect(textAt(instance, 'games/my-fork/CREDITS.md')).toBe('Art by A. Maker, CC-BY 4.0');
    expect(textAt(instance, 'games/my-fork/LICENSE')).toBe('MIT');

    expect(await changeText(setup, 'title.txt')).toBe('Mine');
    expect(textAt(instance, 'games/original/title.txt')).toBe('Newer');
    expect(textAt(instance, 'games/original/package.json')).toBe(manifest({ left: '^1.0.0' }));
  });

  it('marks the commit that changes the shared lockfile, so a retried fork finds it', async () => {
    const { instance, context, op } = await world({
      files: { 'pnpm-lock.yaml': lockfile, 'games/original/package.json': manifest({ left: '^1.0.0' }) },
    });
    await createGame(op, context);
    expect(instance.head().message.split('\n').slice(-2)).toEqual([
      expect.stringMatching(/^Forked-From: g_original@/u),
      'Game-Folder: games/my-fork',
    ]);
  });

  it('copies a game without a lockfile entry as it is', async () => {
    const setup = await world({
      files: { 'games/original/package.json': manifest({}), 'games/original/title.txt': 'Original' },
    });
    expect(await createGame(setup.op, setup.context)).toMatchObject({ ok: true });
    expect(textAt(setup.instance, 'games/my-fork/package.json')).toBe(manifest({}));
    expect(await changeText(setup, 'title.txt')).toBe('Mine');
  });

  it('copies a plain game from a repository of its own', async () => {
    const setup = await world({ own: true, files: { 'index.html': '<h1>Original</h1>', LICENSE: 'MIT' } });
    expect(await createGame(setup.op, setup.context)).toMatchObject({ ok: true });
    expect(textAt(setup.instance, 'games/my-fork/LICENSE')).toBe('MIT');
    expect(await changeText(setup, 'index.html')).toBe('Mine');
    expect(textAt(setup.source, 'index.html')).toBe('<h1>Original</h1>');
  });

  it.each([
    ['LÖVE', { 'main.lua': '', 'ogm/gm.manifest.json': '{}' }, /imported game/u],
    ['Godot', { 'project.godot': '', 'ogm/gm.manifest.json': '{}' }, /imported game/u],
    ['GBA', { 'src/main.c': '', 'ogm/gm.manifest.json': '{}' }, /imported game/u],
    ['archive', { 'index.html': '', 'ogm/gm.manifest.json': '{}' }, /imported game/u],
    ['own build recipe', { 'index.html': '', '.ogm-build.json': '{}' }, /imported game/u],
    ['own packages', { 'package.json': '{}', 'vendor/core.json': '{}' }, /repository of its own/u],
  ])('says why a game in its own repository cannot be forked yet: %s', async (_kind, files, detail) => {
    const { instance, source, context, op } = await world({ own: true, files: files as unknown as Files });
    const before = instance.head().sha;
    expect(await createGame(op, context)).toMatchObject({
      ok: false,
      verdict: { allowed: false, reasons: [{ code: 'path', detail: expect.stringMatching(detail) }] },
    });
    expect(instance.head().sha).toBe(before);
    expect([...instance.calls, ...source.calls].filter(({ route }) => !route.startsWith('GET '))).toEqual([]);
  });

  it('never stores the files of a private repository in a public one', async () => {
    const { instance, context, op } = await world({ own: true, visibility: 'private', files: { 'index.html': 'x' } });
    expect(await createGame(op, context)).toMatchObject({ ok: false, verdict: { reasons: [{ code: 'rights' }] } });
    expect(instance.calls.filter(({ route }) => !route.startsWith('GET '))).toEqual([]);
  });
});
