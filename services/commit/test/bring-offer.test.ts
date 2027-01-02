import { expect, it } from 'vitest';

import { OFFER, VERSION, WELL, design, offerWorld as world, text } from './offer-fixture.js';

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

it('brings what is offered now when an earlier try got no answer', async () => {
  const { original, copy, brought } = world();
  await brought(4);
  copy.commit({ [WELL]: '{"rev":3}\n' });
  const sha = await brought(4);
  expect([original.git(['rev-parse', `refs/ogm/${OFFER}`]), copy.branch(OFFER)]).toEqual([sha, sha]);
  expect(original.text(sha, WELL)).toBe('{"rev":3}\n');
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

it('commits nothing unreleased to a copy that was made public on GitHub', async () => {
  const { original, copy, games, bring, refs } = world();
  expect(await bring(4, { unreleased: true })).toMatchObject({ ok: true });
  const before = [refs(original.directory), refs(copy.directory)];
  games.g_copy!.visibility = 'public';
  expect(await bring(5, { offer: 'offer/next', unreleased: true })).toMatchObject({
    ok: false,
    verdict: { reasons: [{ detail: expect.stringContaining('everyone can read this repository') }] },
  });
  expect([refs(original.directory), refs(copy.directory)]).toEqual(before);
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
  expect(sent).toMatchObject({ ok: true, contents: { ...contents, history: { count: 4 } } });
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
