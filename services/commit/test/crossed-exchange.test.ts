import { expect, it, vi } from 'vitest';

import { WELL, design, text } from './offer-fixture.js';
import { GAME, lines, world } from './take-over-fixture.js';

/* An offer waits while the copy takes over a release, so neither knows of the other (#4996). */
/* Each of these goes back and forth several times between real git repositories. */
vi.setConfig({ testTimeout: 30_000 });

const CHOICES = 'assets.allow.json';

function crossed(alone = false) {
  const fixture = world(alone);
  const names = { gameId: 'g_harbour', copyId: 'g_copy', offer: 'offer/offer_second' };
  const offerAgain = async (more: object, gravity = 9) => {
    const sent = fixture.ok(await fixture.run({ kind: 'bring_offer', ...names, design: text(gravity), ...more }));
    const at = { sha: sent.sha, digest: sent.contents!.digest!, from: fixture.original.branch('main') };
    return { sent, met: await fixture.run({ kind: 'compare_offer', ...names, ...at }) };
  };
  return { ...fixture, offerAgain };
}
const has = (repository: { git(args: string[]): string }, path: string) =>
  repository.git(['ls-tree', '-r', '--name-only', 'main']).split('\n').includes(path);

it.each([
  ['with its original’s history', false],
  ['that started from one commit', true],
])('never undoes what a copy %s changed after a takeover', async (_what, alone) => {
  const { original, copy, brought, take, land, merge } = crossed(alone);
  copy.commit({ 'src/a.js': 'a\n' });
  const offered = await brought(9);
  copy.commit({ [GAME]: lines([3, 'mine']) });
  original.commit({ [GAME]: lines([3, 'theirs']), 'src/new.js': 'new\n', [WELL]: '{"rev":2}\n' });
  const first = await merge({}, [`code/${GAME}`]);
  copy.commit({ 'src/new.js': null, [WELL]: '{"rev":1}\n' });
  await land(await take(offered));
  original.commit({ 'src/more.js': 'more\n' });

  const { met } = await merge({ taken: [offered], takeovers: [first.sha] });
  expect(met.saved).toEqual([]);
  expect([has(copy, 'src/new.js'), has(copy, 'src/more.js')]).toEqual([false, true]);
  expect([copy.text('main', WELL), copy.text('main', GAME)]).toEqual(['{"rev":1}\n', lines([3, 'mine'])]);
});

it.each([
  ['with its original’s history', false],
  ['that started from one commit', true],
])('lets a copy %s go on with what it offered before', async (_what, alone) => {
  const { original, copy, brought, take, land, merge, offerAgain } = crossed(alone);
  copy.commit({ [GAME]: lines([3, 'mine']), 'src/own.js': 'own\n' });
  const offered = await brought(9);
  original.commit({ 'src/new.js': 'new\n' });
  const { sha } = await merge();
  await land(await take(offered));
  copy.commit({ [GAME]: lines([3, 'mine, later']), 'src/own.js': null });

  const { sent, met } = await offerAgain({ taken: [offered], takeovers: [sha] });
  expect(met).toMatchObject({ ok: true, comparison: { saved: [] } });
  /* It says that the offered file goes again. */
  expect(sent.contents).toMatchObject({ code: { files: [GAME, 'src/own.js'], count: 2 } });
});

it('asks nothing again about a scene that both decided in two ways', async () => {
  const { original, copy, brought, run, land, merge } = crossed();
  copy.commit({ [WELL]: '{"rev":7}\n' });
  const offered = await brought(7);
  original.commit({ [WELL]: '{"rev":2}\n', 'design/design.json': text(2) });
  const first = await merge({}, ['scene/well'], 7);
  const from = original.branch('main');
  const taken = { sha: offered, keep: ['scene/well'] };
  const version = { kind: 'save_version' as const, gameId: 'g_harbour', branch: 'branch/b_KEPT', from, taken };
  const kept = await run({ ...version, design: JSON.stringify(design(2)) });
  await land(kept.ok ? kept.sha : '');
  original.commit({ 'src/more.js': 'more\n' });
  const both = { taken: [offered], takeovers: [first.sha] };
  const second = await merge(both, [], 7);
  /* Both knew both states, and the maker decided at the first takeover. */
  expect(second.met.saved).toEqual([]);
  expect(copy.text('main', WELL)).toBe('{"rev":7}\n');
  const known = [second.met.design, ...(second.met.others ?? [])].map((doc) => JSON.parse(doc) as unknown);
  expect(known).toEqual(expect.arrayContaining([design(7), design(2)]));
});

it('asks the maker before what the original’s owner turned down goes from the copy', async () => {
  const { original, copy, brought, run, land, merge } = crossed();
  copy.commit({ [WELL]: '{"rev":7}\n', 'src/own.js': 'own\n' });
  const offered = await brought(7);
  original.commit({ [WELL]: '{"rev":2}\n' });
  const from = original.branch('main');
  const taken = { sha: offered, keep: ['scene/well'] };
  const version = { kind: 'save_version' as const, gameId: 'g_harbour', branch: 'branch/b_KEPT', from, taken };
  const kept = await run({ ...version, design: JSON.stringify(design(9)) });
  await land(kept.ok ? kept.sha : '');
  original.commit({ 'src/own.js': null, 'src/more.js': 'more\n' });

  const { met } = await merge({ taken: [offered] }, ['scene/well', 'code/src/own.js'], 7);
  expect(met.saved).toMatchObject([
    { kind: 'scene', id: 'well', here: 'changed', offered: 'changed' },
    { kind: 'code', id: 'src/own.js', here: 'changed', offered: 'deleted' },
  ]);
  expect(met).toMatchObject({ design: JSON.stringify(design(7)), own: [JSON.stringify(design(9))] });
  expect(copy.text('main', WELL)).toBe('{"rev":7}\n');
  expect(has(copy, 'src/own.js')).toBe(true);
});

it('joins asset choices that crossed, one by one', async () => {
  const { original, copy, brought, take, land, merge } = crossed();
  const chosen = (...ids: string[]) => `${JSON.stringify(ids.map((id) => ({ id })))}\n`;
  original.commit({ [CHOICES]: chosen('a', 'b') });
  const start = await merge();
  copy.commit({ [CHOICES]: chosen('a', 'b', 'mine') });
  const offered = await brought(9, { takeovers: [start.sha] });
  original.commit({ [CHOICES]: chosen('a', 'b', 'theirs') });
  const first = await merge({ takeovers: [start.sha] });
  /* The maker takes out again what came. */
  copy.commit({ [CHOICES]: chosen('a', 'b', 'mine') });
  await land(await take(offered));
  original.commit({ 'src/more.js': 'more\n' });
  const { met } = await merge({ taken: [offered], takeovers: [first.sha, start.sha] });
  expect(met.saved).toEqual([]);
  expect(JSON.parse(copy.text('main', CHOICES))).toEqual([{ id: 'a' }, { id: 'b' }, { id: 'mine' }]);
});

it.each([
  ['keeps', true],
  ['gives up', false],
])('asks about a line that the original put back, and its maker %s it', async (_what, keeps) => {
  const { original, copy, brought, take, land, merge } = crossed();
  copy.commit({ [GAME]: lines([3, 'mine']) });
  const offered = await brought(9);
  await land(await take(offered));
  original.commit({ [GAME]: lines([12, 'theirs']) });
  const { met } = await merge({ taken: [offered] }, keeps ? [`code/${GAME}`] : []);
  expect(met.saved).toMatchObject([{ kind: 'code', id: GAME }]);
  expect(copy.text('main', GAME)).toBe(keeps ? lines([3, 'mine'], [12, 'theirs']) : lines([12, 'theirs']));
});

it('asks nothing when the original left the offered line alone, and brings its credits', async () => {
  const { original, copy, brought, take, land, merge } = crossed();
  copy.commit({ [GAME]: lines([3, 'mine']), 'CREDITS.md': 'one\n' });
  const offered = await brought(9);
  await land(await take(offered));
  original.commit({ [GAME]: lines([3, 'mine'], [12, 'theirs']), 'CREDITS.md': 'one\ntwo\n' });
  const { met } = await merge({ taken: [offered] });
  expect(met.saved).toEqual([]);
  expect(copy.text('main', GAME)).toBe(lines([3, 'mine'], [12, 'theirs']));
  expect(copy.text('main', 'CREDITS.md')).toBe('one\ntwo\n');
});
