import { describe, expect, it } from 'vitest';

import { GitHubRequestError } from '../src/github-request.js';
import { createGame } from '../src/ops/create-game.js';
import { foldDesign } from '../src/ops/fold-design.js';
import { restoreGame } from '../src/ops/restore-game.js';
import { updateAssetAllowlist } from '../src/ops/update-asset-allowlist.js';
import { base64, changeFixture } from './change-fixture.js';
import { FixtureRepository } from './fixture-repository.js';
import { contextWith, fakeRequest } from './helpers.js';

describe('where a game keeps its asset choices', () => {
  const stored = { version: 1, assets: [{ id: 'one', addedBy: 'creator' }] };
  /** A game's repository: the text of its files, by commit and path. */
  const repositoryOf = (path: string, commits: Record<string, Record<string, unknown>>) => {
    const written: string[] = [];
    const { request } = fakeRequest(({ route, parameters }) => {
      if (route.endsWith('/git/ref/{ref}')) return { object: { sha: 'main-sha' } };
      if (route.endsWith('/contents/{path}')) {
        const content = commits[String(parameters.ref)]?.[String(parameters.path)];
        if (content === undefined) throw new GitHubRequestError('missing', 404);
        return { encoding: 'base64', content: Buffer.from(JSON.stringify(content)).toString('base64') };
      }
      if (route.endsWith('/git/commits/{commit_sha}')) return { tree: { sha: 'tree' } };
      if (route.endsWith('/git/trees')) {
        written.push(...(parameters.tree as { path: string }[]).map((file) => file.path));
        return { sha: 'next-tree' };
      }
      return { sha: 'next-sha' };
    });
    const repository = { owner: 'alice', name: 'castle', visibility: 'private' as const, path, slug: 'castle' };
    return { written, context: contextWith(request, {}, repository) };
  };
  const none = { kind: 'update_asset_allowlist' as const, gameId: 'game', additions: [], removals: [] };

  it.each([
    ['its own repository', 'assets.allow.json', {}],
    ['an imported game’s repository', 'ogm/assets.allow.json', { 'ogm/gm.manifest.json': {} }],
  ])('keeps the choices of a game in %s, whatever the game is called', async (_, path, files) => {
    const { written, context } = repositoryOf('', { 'main-sha': { ...files, [path]: stored } });
    expect(await updateAssetAllowlist(none, context)).toMatchObject({ ok: true, allowlist: stored });
    const added = await updateAssetAllowlist({ ...none, additions: [{ id: 'two', addedBy: 'creator' }] }, context);
    expect(added).toMatchObject({ ok: true, sha: 'next-sha' });
    expect(written).toEqual([path]);
  });

  it('reads the choices of an earlier commit, and never changes them there', async () => {
    const path = 'games/castle/assets.allow.json';
    const { written, context } = repositoryOf('games/castle', { 'main-sha': {}, 'first-sha': { [path]: stored } });
    expect(await updateAssetAllowlist(none, context)).toMatchObject({ allowlist: { assets: [] } });
    const first = { ...none, at: 'first-sha' };
    expect(await updateAssetAllowlist(first, context)).toMatchObject({ sha: 'first-sha', allowlist: stored });
    const change = { ...first, additions: [{ id: 'two', addedBy: 'creator' }] };
    expect(await updateAssetAllowlist(change, context)).toMatchObject({ ok: false });
    expect(written).toEqual([]);
  });

  it('leaves the choices alone when an earlier version comes back', async () => {
    const repository = new FixtureRepository();
    repository.seed();
    const templates = {
      render: async () => ({ files: [{ path: 'index.html', content: 'one' }], labels: [], requiredChecks: [] }),
    };
    const context = contextWith(repository.request, { templates });
    const gameId = 'game';
    const op = { kind: 'create_game', slug: 'castle-game', templateRef: 'default', visibility: 'private' } as const;
    const first = await createGame({ ...op, gameId }, context);
    if (!first.ok) throw new Error('create refused');
    const files = [
      { path: 'index.html', content: 'two' },
      { path: 'assets.allow.json', content: JSON.stringify(stored) },
    ];
    await foldDesign({ kind: 'fold_design', gameId, base: repository.head().sha, files }, context);

    expect(await restoreGame({ kind: 'restore_game', gameId, sha: first.sha }, context)).toMatchObject({ ok: true });
    const text = (path: string) =>
      repository.blobText(repository.filesAt(repository.head().sha).get(`games/castle-game/${path}`) ?? '');
    expect(text('index.html')).toBe('one');
    expect(JSON.parse(text('assets.allow.json'))).toEqual(stored);
  });

  it('never lets a new choice stand in the way of a save or a change made on an earlier commit', async () => {
    const { shared, start, run } = changeFixture();
    const gameId = 'g_lantern';
    const path = 'assets.allow.json';
    const choose = (value: object) => shared.commit({ [`games/lantern/${path}`]: JSON.stringify(value) });
    const head = choose(stored);

    const design = JSON.stringify({ schemaVersion: 1, globals: { lamps: 2 }, entities: {} });
    const save = { kind: 'fold_design', gameId, base: start.shared } as const;
    const saved = await run({ ...save, files: [{ path: 'design/design.json', content: design }] });
    expect(saved).toMatchObject({ ok: true });
    expect(shared.git(['rev-parse', `${shared.branch('main')}^`])).toBe(head);

    const change = {
      kind: 'submit_change',
      gameId,
      base: shared.branch('main')!,
      title: 'Choose',
      description: '',
    } as const;
    const next = choose({ version: 1, assets: [] });
    const code = [{ path: 'src/main.js', content: base64('two\n') }];
    expect(await run({ ...change, files: code })).toMatchObject({ ok: true });
    // Unless the change is about the choices themselves.
    const choices = [{ path, content: base64('{"version":1,"assets":[]}\n') }];
    expect(await run({ ...change, files: choices })).toMatchObject({
      ok: false,
      moved: { head: next, changed: [path] },
    });
  });
});
