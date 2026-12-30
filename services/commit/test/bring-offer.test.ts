import { execFileSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import type { CommitOp } from '@ogm/contracts';
import { expect, it } from 'vitest';

import { offerCarrier } from '../src/offer-carrier.js';
import { executeOperation } from '../src/ops/registry.js';
import { changeFixture } from './change-fixture.js';

type BringOffer = Extract<CommitOp, { kind: 'bring_offer' }>;
const OFFER = 'offer/offer_01KDTRY';
const VERSION = 'branch/b_01KDTRY';
const design = (gravity: number) => ({ schemaVersion: 1, globals: { gravity }, entities: {} });
const text = (gravity: number) => `${JSON.stringify(design(gravity), null, 2)}\n`;
const WELL = 'scenes/well.scene.json';

/** An original (`harbour`) and a copy of it, each a real git repository, with git itself between them. */
function world({ related = true } = {}) {
  const fixture = changeFixture();
  const { own: original, shared: copy, games } = fixture;
  original.commit({ 'design/design.json': text(9), [WELL]: '{"rev":1}\n', 'saves/slot.json': '{}\n' });
  games.g_copy = { owner: 'studio', name: 'games', visibility: 'private', path: '', slug: 'copy' };
  if (related) {
    copy.git(['fetch', '-q', original.directory, 'main']);
    copy.git(['reset', '-q', '--hard', 'FETCH_HEAD']);
  } else copy.commit({ 'design/design.json': text(9) });
  const offers = offerCarrier({
    token: async () => 'secret-token',
    url: ({ name }) => (name === 'harbour' ? original : copy).directory,
    temporary: () => mkdtempSync(join(tmpdir(), 'ogm-offer-test-')),
  });
  const run = (op: CommitOp) => executeOperation(op, { ...fixture.context, offers });
  const names = { gameId: 'g_harbour', copyId: 'g_copy', offer: OFFER };
  const bring = (gravity: number, more: Partial<BringOffer> = {}) =>
    run({ kind: 'bring_offer', ...names, design: JSON.stringify(design(gravity)), ...more });
  const brought = async (...args: Parameters<typeof bring>) => {
    const result = await bring(...args);
    if (!result.ok) throw new Error(JSON.stringify(result));
    return result.sha;
  };
  const refs = (directory: string) =>
    execFileSync('git', ['-C', directory, 'for-each-ref', '--format=%(refname)'], { encoding: 'utf8' })
      .trim()
      .split('\n');
  return { ...fixture, original, copy, run, bring, brought, refs, drop: () => run({ kind: 'drop_offer', ...names }) };
}

it('brings what is in Main into the original’s repository, where nothing runs it and main stays', async () => {
  const { original, copy, brought, refs } = world();
  const before = original.branch('main');
  copy.commit({ [WELL]: '{"rev":2}\n' });
  const main = copy.branch('main');

  const sha = await brought(4);
  /* Not a branch: a push to one would start the workflows that came with the offer. */
  expect(refs(original.directory)).toEqual(['refs/heads/main', `refs/ogm/${OFFER}`]);
  expect(original.git(['rev-parse', `refs/ogm/${OFFER}`])).toBe(sha);
  expect([original.branch('main'), copy.branch('main')]).toEqual([before, main]);
  expect([original.text(sha, 'design/design.json'), original.text(sha, WELL)]).toEqual([text(4), '{"rev":2}\n']);
  expect(original.git(['merge-base', 'main', sha])).toBe(before);
  expect(original.git(['log', '-1', '--format=%an %s', sha])).not.toMatch(/maker|creator/iu);
});

it('stays as it was sent, also when it is asked for again', async () => {
  const { original, copy, brought } = world();
  const sha = await brought(4);
  copy.commit({ [WELL]: '{"rev":3}\n' });
  expect(await brought(4)).toBe(sha);
  expect(original.text(`refs/ogm/${OFFER}`, WELL)).toBe('{"rev":1}\n');
});

it('gives back the offer that waits when a new one would hold the same', async () => {
  const { copy, brought, refs } = world();
  const waiting = await brought(4);
  const offer = 'offer/offer_02';
  expect(await brought(4, { offer, waiting })).toBe(waiting);
  expect(refs(copy.directory)).not.toContain(`refs/heads/${offer}`);
  copy.commit({ [WELL]: '{"rev":2}\n' });
  expect(await brought(4, { offer, waiting })).not.toBe(waiting);
});

it('takes a version’s branch, with the scenes saved on main since it was started', async () => {
  const { original, copy, brought, bring } = world();
  copy.commit({ 'scenes/cave.scene.json': '{"rev":1}\n' });
  copy.git(['checkout', '-qb', VERSION]);
  const from = copy.commit({ 'src/main.js': 'two\n', 'scenes/agent.scene.json': '{"rev":1}\n' });
  copy.git(['checkout', '-q', 'main']);
  copy.commit({ [WELL]: '{"rev":2}\n', 'scenes/cave.scene.json': null, 'src/old.js': 'main only\n' });

  const sha = await brought(4, { from });
  const files = original.git(['ls-tree', '-r', '--name-only', sha]).split('\n');
  expect(files.filter((file) => file.startsWith('scenes/'))).toEqual(['scenes/agent.scene.json', WELL]);
  expect([original.text(sha, WELL), original.text(sha, 'src/main.js')]).toEqual(['{"rev":2}\n', 'two\n']);
  expect(original.text(sha, 'src/old.js')).toBe('old\n');
  expect(await bring(4, { offer: 'offer/none', from: 'f'.repeat(40) })).toMatchObject({ ok: false });
});

it('leaves a private copy’s offer with the copy while everyone can read the original', async () => {
  const { original, copy, games, bring, refs } = world();
  games.g_harbour!.visibility = 'public';
  expect(await bring(4)).toMatchObject({ ok: true, stays: true });
  expect(refs(original.directory)).toEqual(['refs/heads/main']);
  expect(refs(copy.directory)).toContain(`refs/heads/${OFFER}`);

  games.g_copy!.visibility = 'public';
  const public_ = await bring(4);
  expect(public_).toMatchObject({ ok: true });
  expect(public_).not.toHaveProperty('stays');
  expect(refs(original.directory)).toContain(`refs/ogm/${OFFER}`);
});

it('refuses a copy with another history or without a repository of its own, and leaves nothing behind', async () => {
  const other = world({ related: false });
  expect(await other.bring(4)).toMatchObject({ ok: false, unrelated: true });
  expect(other.refs(other.original.directory)).toEqual(['refs/heads/main']);
  expect(other.refs(other.copy.directory)).toEqual(['refs/heads/main']);
  expect(await other.bring(4, { copyId: 'g_lantern' })).toMatchObject({ ok: false, unrelated: true });
});

it('says what is in an offer, and writes nothing when only asked', async () => {
  const { original, copy, run, brought, bring, refs } = world();
  copy.commit({ 'saves/slot.json': null, 'scenes/old.scene.json': '{"rev":1}\n' });
  const settings = { name: 'Old well', fields: {}, inPool: false };
  copy.commit({ [WELL]: '{"rev":2}\n', 'scenes/well.settings.json': JSON.stringify(settings) });
  copy.commit({ 'editor/presets/p1.json': JSON.stringify({ label: 'Fast', body: {} }), 'scenes/old.scene.json': null });
  copy.commit({
    'src/main.js': 'two\n',
    '.github/workflows/new.yml': 'on: push\n',
    'assets.allow.json': '{"version":1,"assets":[]}\n',
  });
  const before = [refs(original.directory), refs(copy.directory)];
  const names = { gameId: 'g_harbour', copyId: 'g_copy' };
  const read = (gravity: number) => run({ kind: 'read_offer', ...names, design: JSON.stringify(design(gravity)) });
  const contents = {
    ...{ values: 1, assets: true },
    saved: [
      { kind: 'preset', name: 'Fast', change: 'new' },
      { kind: 'scene', name: 'Old well', change: 'changed' },
    ],
    code: { files: ['.github/workflows/new.yml', 'src/main.js'], count: 2 },
  };
  expect(await read(4)).toMatchObject({ ok: true, contents: { ...contents, history: { count: 4 } } });
  expect(await read(9)).toMatchObject({ contents: { values: 0 } });
  expect([refs(original.directory), refs(copy.directory)]).toEqual(before);

  const sent = await bring(4);
  expect(sent).toMatchObject({ ok: true, contents: { ...contents, history: { count: 5 } } });
  /* Once the original has taken it, the next offer holds only what came after it. */
  original.git(['update-ref', 'refs/heads/main', await brought(4)]);
  original.git(['reset', '-q', '--hard']);
  copy.git(['reset', '-q', '--hard', OFFER]);
  copy.commit({ 'editor/fights/f1.json': JSON.stringify({ label: 'Boss', body: {} }) });
  expect(await read(4)).toMatchObject({
    contents: {
      ...{ values: 0, assets: false, code: { count: 0 }, history: { count: 1 } },
      saved: [{ kind: 'fight', name: 'Boss', change: 'new' }],
    },
  });
});

it('takes a declined offer out of both repositories, also when it is gone already', async () => {
  const { original, copy, brought, drop, refs } = world();
  await brought(4);
  expect(await drop()).toMatchObject({ ok: true });
  expect(await drop()).toMatchObject({ ok: true });
  expect([refs(original.directory), refs(copy.directory)]).toEqual([['refs/heads/main'], ['refs/heads/main']]);
});

it('counts the size limit that comes with chosen music as an asset choice, the rest of the manifest as code', async () => {
  const { original, copy, run } = world();
  original.commit({ 'gm.manifest.json': '{"controls":[]}\n' });
  copy.git(['fetch', '-q', original.directory, 'main']);
  copy.git(['reset', '-q', '--hard', 'FETCH_HEAD']);
  const op = { kind: 'read_offer', gameId: 'g_harbour', copyId: 'g_copy', design: JSON.stringify(design(9)) } as const;
  copy.commit({ 'gm.manifest.json': '{"controls":[],"assetBudgets":{"lazy":{"music-slots":{"mobile":1}}}}\n' });
  expect(await run(op)).toMatchObject({ contents: { assets: true, code: { files: [], count: 0 } } });
  copy.commit({ 'gm.manifest.json': '{"controls":["jump"],"assetBudgets":{}}\n' });
  expect(await run(op)).toMatchObject({ contents: { assets: false, code: { files: ['gm.manifest.json'] } } });
});
