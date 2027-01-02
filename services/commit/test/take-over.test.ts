import type { CommitOp, CommitResult } from '@ogm/contracts';
import { expect, it } from 'vitest';

import { WELL, design, offerWorld, text } from './offer-fixture.js';

/* A copy takes over what its original released since (#4996): the other direction of an offer. */
type TakeOver = Extract<CommitOp, { kind: 'take_over' }>;
const REF = 'offer/offer_over';
const GAME = 'src/game.js';
const lines = (...changed: [number, string][]) =>
  Array.from({ length: 20 }, (_, at) => changed.find(([line]) => line === at)?.[1] ?? `line ${at}`).join('\n') + '\n';

const noted = (released: string) => `g_harbour@${released}`;
function world(alone = false) {
  const fixture = offerWorld({ files: { [GAME]: lines() }, ...(alone ? { noted } : {}) });
  const { original, copy, run } = fixture;
  const ask = (more: Partial<TakeOver> = {}) =>
    run({ kind: 'take_over', gameId: 'g_copy', originalId: 'g_harbour', sha: original.branch('main'), ...more });
  const ok = (result: CommitResult) => {
    if (!result.ok) throw new Error(JSON.stringify(result));
    return result;
  };
  const compare = ({ sha, contents }: { sha: string; contents?: { digest?: string | undefined } | undefined }) =>
    run({
      ...{ kind: 'compare_offer', gameId: 'g_copy', copyId: 'g_harbour', offer: REF, sha },
      ...{ digest: contents!.digest!, from: copy.branch('main') },
    });
  let versions = 0;
  /** The whole way into the copy's Main. */
  const merge = async (more: Partial<TakeOver> = {}, keep: string[] = [], gravity = 9) => {
    const brought = ok(await ask({ offer: REF, ...more }));
    const met = ok(await compare(brought)).comparison!;
    const version = ok(
      await run({
        ...{ kind: 'save_version', gameId: 'g_copy', branch: `branch/b_over${++versions}`, from: copy.branch('main') },
        ...{ design: JSON.stringify(design(gravity)), taken: { sha: brought.sha, keep } },
      }),
    ).sha;
    ok(await run({ kind: 'land_offer', gameId: 'g_copy', sha: version }));
    copy.git(['reset', '-q', '--hard']);
    return { sha: brought.sha, met };
  };
  return { ...fixture, ask, ok, compare, merge };
}

it.each([
  ['with its original’s history', false],
  ['that started from one commit', true],
])('brings a copy %s what the original released, and nothing else', async (_what, alone) => {
  const { original, copy, ask, merge, refs } = world(alone);
  copy.commit({ 'src/own.js': 'own\n' });
  const secret = original.commit({ 'src/key.js': 'a name\n' });
  original.commit({ 'src/key.js': null, '.github/workflows/x.yml': 'on: push\n', 'saves/slot.json': '{"a":1}\n' });
  const release = original.commit({ [WELL]: '{"rev":2}\n', 'design/design.json': text(4), 'src/new.js': 'new\n' });
  original.commit({ 'src/later.js': 'not released\n' });
  const before = [refs(original.directory), refs(copy.directory), copy.branch('main')];

  const contents = {
    ...{ values: 1, assets: false, saved: [{ kind: 'scene', name: 'well', change: 'changed' }] },
    ...{ code: { files: ['src/new.js'], count: 1 }, history: { commits: [], count: 0 } },
  };
  expect(await ask({ sha: release })).toEqual({ ok: true, sha: release, contents });
  expect([refs(original.directory), refs(copy.directory), copy.branch('main')]).toEqual(before);

  const { sha, met } = await merge({ sha: release });
  expect(met).toMatchObject({ saved: [], design: JSON.stringify(design(9)) });
  expect(refs(original.directory)).toEqual(before[0]);
  const files = copy.git(['ls-tree', '-r', '--name-only', 'main']).split('\n');
  expect(files).toEqual(expect.arrayContaining(['src/new.js', 'src/own.js']));
  for (const path of ['src/later.js', 'src/key.js', '.github/workflows/x.yml']) expect(files).not.toContain(path);
  expect(copy.text('main', WELL)).toBe('{"rev":2}\n');
  const all = copy.git(['rev-list', '--all']).split('\n');
  for (const commit of [release, secret]) expect(all).not.toContain(commit);
  expect(copy.git(['log', '-1', '--format=%an', sha])).not.toMatch(/Test/u);
  /* Nothing is left to take over. */
  expect(await ask({ sha: release, takeovers: [sha] })).toMatchObject({ contents: { values: 0, code: { count: 0 } } });
});

it.each([
  ['with its original’s history', false],
  ['that started from one commit', true],
])('lets a copy %s send an offer that was refused because of the same file', async (_what, alone) => {
  const { original, copy, run, merge } = world(alone);
  copy.commit({ [GAME]: lines([3, 'mine'], [15, 'also mine']) });
  original.commit({ [GAME]: lines([3, 'theirs'], [8, 'also theirs']) });
  const names = { gameId: 'g_harbour', copyId: 'g_copy', offer: 'offer/offer_back' };
  const offered = async (more: object = {}) => {
    const sent = await run({ kind: 'bring_offer', ...names, design: text(9), ...more });
    if (!sent.ok) throw new Error(JSON.stringify(sent));
    const at = { sha: sent.sha, digest: sent.contents!.digest!, from: original.branch('main') };
    return { sent, met: await run({ kind: 'compare_offer', ...names, ...at }) };
  };
  expect((await offered()).met).toMatchObject({ ok: false, clashes: [GAME] });

  /* The maker's own line stays, and everything that only one of the two changed. */
  const { sha, met } = await merge({}, [`code/${GAME}`]);
  expect(met.saved).toMatchObject([{ kind: 'code', id: GAME, here: 'changed', offered: 'changed' }]);
  const joined = lines([3, 'mine'], [8, 'also theirs'], [15, 'also mine']);
  expect(copy.text('main', GAME)).toBe(joined);

  const again = await offered({ takeovers: [sha] });
  expect(again.met).toMatchObject({ ok: true, comparison: { saved: [] } });
  expect(again.sent.contents).toMatchObject({ values: 0, code: { files: [GAME], count: 1 } });
  expect(original.text(again.sent.sha, GAME)).toBe(joined);
});

it('takes the original’s line where both changed it, when its maker chose that', async () => {
  const { original, copy, merge } = world();
  copy.commit({ [GAME]: lines([3, 'mine'], [15, 'also mine']), 'src/gone.js': 'one\n' });
  original.commit({ [GAME]: lines([3, 'theirs'], [8, 'also theirs']), 'src/gone.js': 'two\n' });
  const { met } = await merge({}, ['code/src/gone.js']);
  expect(met.saved.map(({ id }) => id)).toEqual([GAME, 'src/gone.js']);
  expect(copy.text('main', GAME)).toBe(lines([3, 'theirs'], [8, 'also theirs'], [15, 'also mine']));
  expect(copy.text('main', 'src/gone.js')).toBe('one\n');
});

it('asks about a file that one of the two deleted, and never deletes it unasked', async () => {
  const { original, copy, merge } = world();
  copy.commit({ [GAME]: lines([3, 'mine']) });
  original.commit({ [GAME]: null });
  const { met } = await merge({}, [`code/${GAME}`]);
  expect(met.saved).toMatchObject([{ kind: 'code', id: GAME, here: 'changed', offered: 'deleted' }]);
  expect(copy.text('main', GAME)).toBe(lines([3, 'mine']));
});

it('asks nothing again that was decided at an earlier takeover', async () => {
  const { original, copy, merge } = world();
  copy.commit({ [GAME]: lines([3, 'mine']), [WELL]: '{"rev":7}\n' });
  original.commit({ [GAME]: lines([3, 'theirs']), [WELL]: '{"rev":2}\n' });
  const first = await merge({}, [`code/${GAME}`, 'scene/well']);
  original.commit({ 'src/more.js': 'more\n' });
  const second = await merge({ takeovers: [first.sha] });
  expect(second.met.saved).toEqual([]);
  expect([copy.text('main', GAME), copy.text('main', WELL), copy.text('main', 'src/more.js')]).toEqual([
    ...[lines([3, 'mine']), '{"rev":7}\n', 'more\n'],
  ]);
});

it.each([
  ['with its original’s history', false],
  ['that started from one commit', true],
])('asks a copy %s nothing about what the original has from its own offer', async (_what, alone) => {
  const { original, copy, brought, take, land, ask, merge } = world(alone);
  copy.commit({ [GAME]: lines([3, 'mine']) });
  const offered = await brought(4);
  await land(await take(offered));
  const release = original.branch('main');
  copy.commit({ [GAME]: lines([3, 'mine, later']) });
  /* The original has the offer and nothing of its own. */
  expect(await ask({ taken: [offered] })).toMatchObject({ contents: { saved: [], code: { count: 0 } } });
  original.commit({ 'src/more.js': 'more\n' });
  expect(release).not.toBe(original.branch('main'));
  const { met } = await merge({ taken: [offered] });
  expect(met).toMatchObject({ saved: [], design: JSON.stringify(design(4)) });
  expect([copy.text('main', GAME), copy.text('main', 'src/more.js')]).toEqual([lines([3, 'mine, later']), 'more\n']);
});

it('goes on from the last release while an offer that the original took isn’t released', async () => {
  const { original, copy, brought, take, land, merge } = world();
  const release = original.commit({ 'src/new.js': 'new\n' });
  copy.commit({ 'src/own.js': 'own\n' });
  const offered = await brought(4);
  await land(await take(offered));
  const { met } = await merge({ sha: release, taken: [offered] });
  expect(met.saved).toEqual([]);
  expect([copy.text('main', 'src/new.js'), copy.text('main', 'src/own.js')]).toEqual(['new\n', 'own\n']);
});

it('has nothing to take over after the original went back to an older release', async () => {
  const { original, ask, merge } = world();
  const older = original.commit({ 'src/one.js': 'one\n' });
  original.commit({ 'src/two.js': 'two\n' });
  const { sha } = await merge();
  expect(await ask({ sha: older, takeovers: [sha] })).toMatchObject({ contents: { code: { count: 0 } } });
});

it('brings nothing that the copy may not hold, and nothing that isn’t on the original’s Main', async () => {
  const { original, copy, games, ask, context, refs } = world();
  games.g_copy!.visibility = 'public';
  const seen: unknown[] = [];
  context.gate.evaluate = async (input) => {
    seen.push([input.gameId, input.repository.visibility]);
    return { allowed: false, reasons: [{ code: 'rights', detail: 'not for everyone' }] };
  };
  original.commit({ 'src/new.js': 'new\n' });
  expect(await ask({ offer: REF })).toMatchObject({ ok: false, verdict: { reasons: [{ code: 'rights' }] } });
  expect(seen).toEqual([['g_copy', 'public']]);
  expect(refs(copy.directory)).toEqual(['refs/heads/main']);

  original.git(['checkout', '-qb', 'branch/b_secret']);
  const sha = original.commit({ 'src/secret.js': 'secret\n' });
  expect(await ask({ offer: REF, sha })).toMatchObject({ ok: false });
  expect(await ask({ sha: 'f'.repeat(40) })).toMatchObject({ ok: false });
});

it('takes the word of a copy for what it took over only when the files agree', async () => {
  const { original, copy, run } = world();
  const release = original.commit({ 'src/new.js': 'new\n' });
  const message = `takeover: what the original released\n\nTaken-From: ${release}`;
  copy.commit({ 'src/hidden.js': 'hidden\n' });
  copy.git(['-c', 'user.name=T', '-c', 'user.email=t@example.invalid', 'commit', '-q', '--allow-empty', '-m', message]);
  const read = { kind: 'read_offer' as const, gameId: 'g_harbour', copyId: 'g_copy', design: text(9) };
  expect(await run({ ...read, takeovers: [copy.branch('main')] })).toMatchObject({
    contents: { code: { files: ['src/hidden.js'] } },
  });
});
