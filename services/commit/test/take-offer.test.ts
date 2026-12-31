import type { CommitOp, LockEntry } from '@ogm/contracts';
import { expect, it, vi } from 'vitest';

import { executeOperation } from '../src/ops/registry.js';
import { OFFER, WELL, design, offerWorld, text } from './offer-fixture.js';

type SaveVersion = Extract<CommitOp, { kind: 'save_version' }>;
const TAKEN = 'branch/b_01KDTAKEN';
const lines = (...changed: [number, string][]) =>
  `${Array.from({ length: 12 }, (_, at) => changed.find(([line]) => line === at)?.[1] ?? `line ${at}`).join('\n')}\n`;

function world(files: Record<string, string> = {}) {
  const fixture = offerWorld({ files });
  const { run, original } = fixture;
  const take = (sha: string, keep: string[] = [], more: Partial<SaveVersion> = {}) =>
    run({
      ...{ kind: 'save_version', gameId: 'g_harbour', branch: TAKEN, from: original.branch('main') },
      ...{ design: JSON.stringify(design(4)), taken: { sha, keep }, ...more },
    });
  const taken = async (...args: Parameters<typeof take>) => {
    const result = await take(...args);
    if (!result.ok) throw new Error(JSON.stringify(result));
    return result.sha;
  };
  const filesAt = (sha: string) => original.git(['ls-tree', '-r', '--name-only', sha]).split('\n');
  return { ...fixture, take, taken, filesAt };
}

it('merges an offer into a version of an untouched original without a question', async () => {
  const { original, copy, brought, compare, taken, refs, filesAt } = world();
  const main = original.branch('main');
  copy.commit({ [WELL]: '{"rev":2}\n', 'src/main.js': 'two\n', 'src/new.js': 'new\n', 'src/old.js': null });
  copy.commit({ 'editor/presets/p1.json': '{"label":"Fast","body":{}}\n', 'saves/slot.json': null });
  const offered = await brought(4);

  const compared = await compare(offered);
  expect(compared).toMatchObject({ ok: true, comparison: { saved: [] } });
  expect(JSON.parse(compared.ok ? compared.comparison!.design : '')).toEqual(design(9));
  /* Asking changes nothing that anybody sees. */
  expect(refs(original.directory)).toEqual(['refs/heads/main', `refs/ogm/${OFFER}`]);

  const sha = await taken(offered);
  expect(original.branch(TAKEN)).toBe(sha);
  expect(original.branch('main')).toBe(main);
  expect(original.git(['log', '-1', '--format=%P', sha])).toBe(`${main} ${offered}`);
  expect(filesAt(sha)).toEqual(expect.arrayContaining(['src/new.js', 'editor/presets/p1.json', 'saves/slot.json']));
  expect(filesAt(sha)).not.toContain('src/old.js');
  expect([original.text(sha, WELL), original.text(sha, 'src/main.js')]).toEqual(['{"rev":2}\n', 'two\n']);
  expect(original.text(sha, 'design/design.json')).toBe(text(4));
  /* Once more, because the answer got lost. */
  expect(await taken(offered)).toBe(sha);
});

it('leaves the workflows of the copy out, so that none of them runs in the original', async () => {
  const { original, copy, brought, taken, filesAt } = world();
  const ci = original.text('main', '.github/workflows/ci.yml');
  copy.commit({
    '.github/workflows/new.yml': 'on: push\n',
    '.github/workflows/ci.yml': 'on: push\n',
    'src/a.js': 'a\n',
  });
  const sha = await taken(await brought(4));
  expect(filesAt(sha)).toContain('src/a.js');
  expect(filesAt(sha)).not.toContain('.github/workflows/new.yml');
  expect(original.text(sha, '.github/workflows/ci.yml')).toBe(ci);
});

it('asks for each scene that both changed, and takes or keeps it whole', async () => {
  const { original, copy, brought, compare, taken, filesAt } = world({
    'scenes/well.settings.json': JSON.stringify({ name: 'Old well', fields: {}, inPool: true }),
    'scenes/cave.scene.json': '{"rev":1}\n',
    'scenes/same.scene.json': '{"rev":1}\n',
  });
  copy.commit({
    [WELL]: '{"rev":2}\n',
    'scenes/cave.scene.json': '{"rev":2}\n',
    'scenes/same.scene.json': '{"rev":3}\n',
  });
  const settings = JSON.stringify({ name: 'Deep well', fields: {}, inPool: true });
  original.commit({ 'scenes/well.settings.json': settings, 'scenes/cave.scene.json': null });
  original.commit({ 'scenes/same.scene.json': '{"rev":3}\n', 'src/released.js': 'since then\n' });
  const offered = await brought(4);
  expect(await compare(offered)).toMatchObject({
    comparison: {
      saved: [
        { kind: 'scene', id: 'cave', name: 'cave', here: 'deleted', offered: 'changed' },
        { kind: 'scene', id: 'well', name: 'Deep well', here: 'changed', offered: 'changed' },
      ],
    },
  });

  const kept = await taken(offered, ['scene/well']);
  expect([original.text(kept, WELL), original.text(kept, 'scenes/well.settings.json')]).toEqual([
    '{"rev":1}\n',
    settings,
  ]);
  expect(original.text(kept, 'scenes/cave.scene.json')).toBe('{"rev":2}\n');
  expect(original.text(kept, 'src/released.js')).toBe('since then\n');
  const theirs = await taken(offered, ['scene/cave'], { branch: 'branch/b_other' });
  expect(original.text(theirs, WELL)).toBe('{"rev":2}\n');
  expect(original.text(theirs, 'scenes/well.settings.json')).toContain('Old well');
  expect(filesAt(theirs)).not.toContain('scenes/cave.scene.json');
});

it('joins code that both changed at different places, and names what it can’t join', async () => {
  const { original, copy, brought, taken } = world({ 'src/game.js': lines() });
  copy.commit({ 'src/game.js': lines([1, 'theirs']) });
  original.commit({ 'src/game.js': lines([10, 'ours']) });
  const sha = await taken(await brought(4));
  expect(original.text(sha, 'src/game.js')).toBe(lines([1, 'theirs'], [10, 'ours']));

  const other = world({ 'src/game.js': lines() });
  other.copy.commit({ 'src/game.js': lines([1, 'theirs']), 'src/main.js': null });
  other.original.commit({ 'src/game.js': lines([1, 'ours']), 'src/main.js': 'changed\n' });
  const offered = await other.brought(4);
  expect(await other.compare(offered)).toMatchObject({ ok: false, clashes: ['src/game.js', 'src/main.js'] });
  expect(await other.take(offered)).toMatchObject({ ok: false });
  expect(other.refs(other.original.directory)).not.toContain(`refs/heads/${TAKEN}`);
});

const asset = (id: string, audience: 'private' | 'public' = 'public'): LockEntry => ({
  ...{ id: `t1:pack/${id}@1`, sha256: 'a'.repeat(64), path: `${id}.png`, source: 'library', license: 'CC0-1.0' },
  rights: { uses: ['in-game'], audience, redistribution: 'free', attribution: null },
  credit: { pack: `pack-${id}`, title: `Pack ${id}`, licenseSource: 'x', attribution: 'x', source: { label: 'x' } },
  added: '2026-12-01',
});
const lock = (...assets: LockEntry[]) =>
  `${JSON.stringify({ version: 1, minor: 0, family: 'any', pov: 'side', assets }, null, 2)}\n`;
const allow = (...ids: string[]) =>
  `${JSON.stringify({ version: 1, assets: ids.map((id) => ({ id, addedBy: 'creator' })) }, null, 2)}\n`;

it('joins the asset lists of both and writes the credits of what they hold together', async () => {
  const fixture = world({ 'assets.lock.json': lock(asset('b')), 'assets.allow.json': allow('b', 'gone') });
  const { original, copy, brought, context } = fixture;
  copy.commit({ 'assets.lock.json': lock(asset('a'), asset('b')), 'assets.allow.json': allow('a', 'b') });
  original.commit({ 'assets.lock.json': lock(asset('b'), asset('c')), 'assets.allow.json': allow('b', 'c', 'gone') });
  const offered = await brought(4);
  /* Whether the library holds these is not what this test asks. */
  context.gate.evaluate = async () => ({ allowed: true, reasons: [] });
  const sha = await fixture.taken(offered);
  const ids = (path: string) =>
    (JSON.parse(original.text(sha, path)) as { assets: { id: string }[] }).assets.map(({ id }) => id);
  expect(ids('assets.lock.json')).toEqual(['t1:pack/a@1', 't1:pack/b@1', 't1:pack/c@1']);
  expect(ids('assets.allow.json')).toEqual(['a', 'b', 'c']);
  for (const id of ['a', 'b', 'c']) expect(original.text(sha, 'CREDITS.md')).toContain(`Pack ${id}`);
});

it('names an asset that the original may not hold, and takes nothing', async () => {
  const { original, copy, games, brought, compare, take, refs } = world({ 'assets.lock.json': lock() });
  copy.commit({ 'assets.lock.json': lock(asset('secret', 'private')) });
  const offered = await brought(4);
  games.g_harbour!.visibility = 'public';
  for (const result of [await compare(offered), await take(offered)]) {
    expect(result).toMatchObject({ ok: false });
    expect(JSON.stringify(result)).toContain('t1:pack/secret@1');
  }
  expect(refs(original.directory)).not.toContain(`refs/heads/${TAKEN}`);
});

it('brings an offer that waited in a private copy only when it is taken', async () => {
  const { original, games, brought, compare, refs } = world();
  games.g_harbour!.visibility = 'public';
  const offered = await brought(4);
  expect(refs(original.directory)).toEqual(['refs/heads/main']);
  expect(await compare(offered)).toMatchObject({ ok: true });
  expect(refs(original.directory)).toContain(`refs/ogm/${OFFER}`);
});

it('merges a taken offer into Main with everything but the design, and keeps what its owner kept', async () => {
  const settings = JSON.stringify({ name: 'Old well', fields: {}, inPool: true });
  const { original, copy, brought, taken, run, filesAt } = world({
    'scenes/well.settings.json': settings,
    'scenes/cave.scene.json': '{"rev":1}\n',
    'src/old.js': 'old\n',
  });
  copy.commit({
    [WELL]: '{"rev":2}\n',
    'scenes/cave.scene.json': '{"rev":2}\n',
    'src/new.js': 'new\n',
    'src/old.js': null,
  });
  original.commit({ 'scenes/cave.scene.json': '{"rev":3}\n' });
  const version = await taken(await brought(4), ['scene/cave']);
  original.commit({ 'src/since.js': 'since then\n' });
  const land = { kind: 'land_offer' as const, gameId: 'g_harbour', sha: version };
  const main = original.branch('main');
  expect(await run({ ...land, check: true })).toEqual({
    ...{ ok: true, sha: main },
    landing: {
      rebuild: true,
      saved: [],
      saves: [
        {
          ...{ kind: 'scene', id: 'well', name: 'Old well' },
          files: [
            { path: WELL, content: '{"rev":2}\n' },
            { path: 'scenes/well.settings.json', content: settings },
          ],
        },
      ],
    },
  });
  expect(original.branch('main')).toBe(main);

  expect(await run(land)).toMatchObject({ ok: true });
  const landed = original.branch('main');
  expect(original.git(['log', '-1', '--format=%P', landed])).toBe(`${main} ${version}`);
  expect(filesAt(landed)).toEqual(expect.arrayContaining(['src/new.js', 'src/since.js']));
  expect(filesAt(landed)).not.toContain('src/old.js');
  expect([original.text(landed, WELL), original.text(landed, 'scenes/cave.scene.json')]).toEqual([
    '{"rev":2}\n',
    '{"rev":3}\n',
  ]);
  /* A release writes the design. */
  expect(original.text(landed, 'design/design.json')).toBe(text(9));
  /* Once more, because the answer got lost. */
  expect(await run(land)).toEqual({ ok: true, sha: landed });
});

it('names what changed in Main since the version took the offer, and leaves the choice of it to the studio', async () => {
  const { original, copy, brought, taken, run } = world({ 'src/game.js': lines() });
  copy.commit({ [WELL]: null, 'src/game.js': lines([1, 'theirs']) });
  const version = await taken(await brought(4));
  original.commit({ [WELL]: '{"rev":5}\n' });
  const land = { kind: 'land_offer' as const, gameId: 'g_harbour', sha: version };
  expect(await run({ ...land, check: true })).toMatchObject({
    landing: {
      saved: [{ kind: 'scene', id: 'well', here: 'changed', offered: 'deleted' }],
      saves: [{ id: 'well', files: [] }],
    },
  });
  expect(await run(land)).toMatchObject({ ok: true });
  expect(original.text('main', WELL)).toBe('{"rev":5}\n');

  const other = world({ 'src/game.js': lines() });
  other.copy.commit({ 'src/game.js': lines([1, 'theirs']) });
  const sha = await other.taken(await other.brought(4));
  other.original.commit({ 'src/game.js': lines([1, 'ours']) });
  const main = other.original.branch('main');
  expect(await other.run({ ...land, sha })).toMatchObject({ ok: false, clashes: ['src/game.js'] });
  expect(other.original.branch('main')).toBe(main);
});

it('says that scenes and asset choices alone need no build', async () => {
  const { copy, brought, taken, run } = world();
  copy.commit({ [WELL]: '{"rev":2}\n', 'assets.allow.json': allow('a') });
  const sha = await taken(await brought(4));
  expect(await run({ kind: 'land_offer', gameId: 'g_harbour', sha, check: true })).toMatchObject({
    landing: { rebuild: false, saves: [{ id: 'well' }] },
  });
});

const note = (id: string, text: string) =>
  `${JSON.stringify({ version: 1, assets: [{ id, addedBy: 'x', note: text }] })}\n`;
const noteIn = (json: string) => (JSON.parse(json) as { assets: { note: string }[] }).assets.map((each) => each.note);

it('asks about an asset that both changed, and takes what its owner chose', async () => {
  const path = 'assets.allow.json';
  const fixture = world({ [path]: note('sword', 'old') });
  const { original, copy, brought, compare, taken } = fixture;
  copy.commit({ [path]: note('sword', 'theirs') });
  original.commit({ [path]: note('sword', 'ours') });
  const offered = await brought(4);
  const clash = { kind: 'asset', id: 'sword', here: 'changed', offered: 'changed', seen: expect.any(String) };
  expect(await compare(offered)).toMatchObject({ comparison: { saved: [clash] } });
  expect(noteIn(original.text(await taken(offered, ['asset/sword']), path))).toEqual(['ours']);
  const more = { branch: 'branch/b_other' };
  expect(noteIn(original.text(await taken(offered, [], more), path))).toEqual(['theirs']);
});

it('asks nothing about an asset that both chose, whoever wrote it down', async () => {
  const path = 'assets.allow.json';
  const by = (who: string) => `${JSON.stringify({ version: 1, assets: [{ id: 'sword', addedBy: who }] })}\n`;
  const { original, copy, brought, compare } = world();
  copy.commit({ [path]: by('a') });
  original.commit({ [path]: by('b') });
  expect(await compare(await brought(4))).toMatchObject({ comparison: { saved: [] } });
});

it('puts a chosen asset into Main only if Main still has what its owner saw, and says when it doesn’t', async () => {
  const path = 'assets.allow.json';
  const { original, copy, brought, taken, run } = world({ [path]: note('sword', 'old') });
  copy.commit({ [path]: note('sword', 'theirs') });
  const land = { kind: 'land_offer' as const, gameId: 'g_harbour', sha: await taken(await brought(4)) };
  original.commit({ [path]: note('sword', 'ours') });
  const checked = await run({ ...land, check: true });
  const [clash] = checked.ok ? checked.landing!.saved : [];
  expect(clash).toMatchObject({ kind: 'asset', id: 'sword' });
  const take = [{ id: 'sword', seen: clash!.seen! }];
  const before = original.branch('main');

  original.commit({ [path]: note('sword', 'ours, later') });
  expect(await run({ ...land, take })).toMatchObject({ ok: true, landing: { saved: [{ id: 'sword' }] } });
  expect(noteIn(original.text('main', path))).toEqual(['ours, later']);

  original.git(['reset', '-q', '--hard', before]);
  expect(await run({ ...land, take })).toEqual({ ok: true, sha: original.branch('main') });
  expect(noteIn(original.text('main', path))).toEqual(['theirs']);
});

it('leaves nothing in a public original when a take ends in a clash of code', async () => {
  const { original, copy, games, brought, compare, refs } = world({ 'src/game.js': lines() });
  games.g_harbour!.visibility = 'public';
  copy.commit({ 'src/game.js': lines([1, 'theirs']) });
  const sha = await brought(4);
  original.commit({ 'src/game.js': lines([1, 'ours']) });
  for (let time = 0; time < 2; time++) {
    expect(await compare(sha)).toMatchObject({ ok: false, clashes: ['src/game.js'] });
    expect(refs(original.directory)).toEqual(['refs/heads/main']);
  }
});

it.each(['a version', 'the offer itself'])('brings back nothing that Main took out again, with %s', async (what) => {
  const { original, copy, brought, taken, run } = world();
  const itself = what !== 'a version';
  const land = async (offered: string, branch?: string) => {
    const sha = itself ? offered : await taken(offered, [], branch ? { branch } : {});
    const op = { kind: 'land_offer' as const, gameId: 'g_harbour', sha, ...(itself ? { offer: true as const } : {}) };
    expect(await run({ ...op, check: true })).toMatchObject({ ok: true });
    expect(await run(op)).toMatchObject({ ok: true });
    original.git(['reset', '-q', '--hard']);
  };
  copy.commit({ 'src/first.js': 'first\n' });
  const first = await brought(4);
  /* Git takes the later of two last common commits, and its clock counts seconds. */
  await new Promise((resolve) => setTimeout(resolve, 1100));
  const update = original.commit({ 'notes.md': 'notes\n' });
  await land(first);
  original.commit({ 'src/first.js': null });
  copy.git(['fetch', '-q', original.directory, `${update}:refs/heads/update`]);
  copy.git(['reset', '-q', '--hard']);
  copy.git(['-c', 'user.name=T', '-c', 'user.email=t@example.invalid', 'merge', '-q', '--no-ff', '-m', 'm', 'update']);
  copy.commit({ 'src/second.js': 'second\n' });
  const second = await brought(4, { offer: 'offer/offer_02', taken: [first] });
  expect(original.git(['log', '-1', '--format=%P', second])).toBe(`${first} ${update}`);
  await land(second, 'branch/b_02');
  const files = original.git(['ls-tree', '-r', '--name-only', 'main']).split('\n');
  expect(files).toContain('src/second.js');
  expect(files).not.toContain('src/first.js');
});

it('holds a taken offer in a public original, also when an earlier try ended in a clash', async () => {
  const { original, copy, games, brought, compare, taken, refs, filesAt } = world({ 'src/game.js': lines() });
  games.g_harbour!.visibility = 'public';
  copy.commit({ 'src/game.js': lines([1, 'theirs']), 'src/new.js': 'new\n' });
  const sha = await brought(4);
  original.commit({ 'src/game.js': lines([1, 'ours']) });
  expect(await compare(sha)).toMatchObject({ ok: false, clashes: ['src/game.js'] });
  original.commit({ 'src/game.js': lines() });
  expect(await compare(sha)).toMatchObject({ ok: true });
  expect(refs(original.directory)).toEqual(['refs/heads/main', `refs/ogm/${OFFER}`]);
  original.git(['reflog', 'expire', '--expire=now', '--all']);
  original.git(['gc', '-q', '--prune=now']);
  expect(filesAt(await taken(sha))).toContain('src/new.js');
});

it('saves no version without the offer that it took', async () => {
  const { original, take, refs } = world();
  expect(await take('e'.repeat(40))).toMatchObject({ ok: false });
  expect(refs(original.directory)).toEqual(['refs/heads/main']);
});

it('starts no second merge of an offer into Main while the first one runs', async () => {
  const { context, offers, brought, take, original } = offerWorld();
  const sha = await take(await brought(4));
  let release!: () => void;
  const gate = new Promise<void>((resolve) => (release = resolve));
  const forOwner = vi.fn<typeof context.app.forOwner>(async (owner) => {
    await gate;
    return context.app.forOwner(owner);
  });
  const slow = { ...context, offers, app: { ...context.app, forOwner } };
  const land = () => executeOperation({ kind: 'land_offer', gameId: 'g_harbour', sha }, slow);
  const both = Promise.all([land(), land()]);
  await new Promise((resolve) => setTimeout(resolve, 20));
  expect(forOwner).toHaveBeenCalledOnce();
  release();
  const [first, second] = await both;
  expect(first).toMatchObject({ ok: true, sha: original.branch('main') });
  expect(second).toEqual({ ok: true, sha: original.branch('main') });
});
