import { expect, it } from 'vitest';

import { OFFER, WELL, offerWorld, text } from './offer-fixture.js';

/*
 * Offers from a copy that came without its original's history (#4912). The two share no commit, but the first commit of
 * the copy names the one it was made from.
 */
const world = (noted = (released: string) => `g_harbour@${released}`) => offerWorld({ noted });
type World = ReturnType<typeof world>;
const inOriginal = ({ original }: World) => original.git(['rev-list', '--all']).split('\n');

it('offers one commit on top of the one the copy was made from', async () => {
  const fixture = world();
  const { original, copy, released, run, brought, take, land, refs } = fixture;
  copy.commit({ 'src/new.js': 'new\n', '.github/workflows/mine.yml': 'on: push\n', [WELL]: '{"rev":2}\n' });
  original.commit({ 'src/later.js': 'later\n' });

  const names = { gameId: 'g_harbour', copyId: 'g_copy' };
  expect(await run({ kind: 'read_offer', ...names, design: text(4) })).toMatchObject({
    contents: {
      ...{ values: 1, saved: [{ change: 'changed' }], assets: false },
      ...{ code: { files: ['.github/workflows/mine.yml', 'src/new.js'], count: 2 }, history: { count: 1 } },
    },
  });
  const sha = await brought(4);
  expect(original.git(['log', '-1', '--format=%P', sha])).toBe(released);
  expect(refs(original.directory)).toEqual(['refs/heads/main', `refs/ogm/${OFFER}`]);
  /* Neither the copy's commits nor its workflow come along, and what the copy never had is not taken away. */
  expect(
    copy
      .git(['rev-list', '--all'])
      .split('\n')
      .filter((each) => inOriginal(fixture).includes(each)),
  ).toEqual([]);
  expect(original.git(['diff', '--name-only', released, sha]).split('\n')).toEqual([
    'design/design.json',
    WELL,
    'src/new.js',
  ]);

  await land(await take(sha));
  expect(['src/new.js', 'src/later.js', 'saves/slot.json'].map((path) => original.text('main', path))).toEqual([
    ...['new\n', 'later\n', '{}\n'],
  ]);
});

it('goes on from the last offer that was taken', async () => {
  const { original, copy, run, brought, compare, take, land } = world();
  copy.commit({ [WELL]: '{"rev":2}\n' });
  const first = await brought(4);
  await land(await take(first));
  original.commit({ [WELL]: '{"rev":5}\n' });
  copy.commit({ 'src/more.js': 'more\n' });
  const taken = [first];
  const read = { kind: 'read_offer' as const, gameId: 'g_harbour', copyId: 'g_copy', design: text(4), taken };
  expect(await run(read)).toMatchObject({
    contents: { values: 0, saved: [], code: { files: ['src/more.js'] }, history: { count: 1 } },
  });
  const second = await brought(4, { offer: 'offer/offer_02', taken });
  expect(original.git(['log', '-1', '--format=%P', second])).toBe(first);
  expect(await compare(second)).toMatchObject({ ok: true, comparison: { saved: [] } });
  await land(await take(second, 'branch/b_02'));
  expect([original.text('main', WELL), original.text('main', 'src/more.js')]).toEqual(['{"rev":5}\n', 'more\n']);
});

it('knows an offer that already waits', async () => {
  const { copy, brought } = world();
  copy.commit({ 'src/new.js': 'new\n' });
  const waiting = await brought(4);
  expect(await brought(4, { waiting })).toBe(waiting);
  copy.commit({ 'src/new.js': 'newer\n' });
  expect(await brought(4, { waiting })).not.toBe(waiting);
});

it('keeps an offer to a public original in the copy until it is taken, and brings exactly that one', async () => {
  const fixture = world();
  const { original, copy, games, brought, compare, refs } = fixture;
  games.g_harbour!.visibility = 'public';
  copy.commit({ 'src/new.js': 'new\n' });
  const sha = await brought(4);
  expect(refs(original.directory)).toEqual(['refs/heads/main']);

  /* The copy's maker can write there: another commit in its place is not what the owner was shown. */
  const kept = copy.git(['rev-parse', `refs/ogm/offered/${sha}`]);
  copy.git(['update-ref', `refs/ogm/offered/${sha}`, copy.git(['rev-parse', 'main'])]);
  await expect(compare(sha)).rejects.toThrow();
  expect(refs(original.directory)).toEqual(['refs/heads/main']);

  copy.git(['update-ref', `refs/ogm/offered/${sha}`, kept]);
  expect(await compare(sha)).toMatchObject({ ok: true, sha });
  expect(original.git(['rev-parse', `refs/ogm/${OFFER}`])).toBe(sha);
});

it.each([
  ['another game', (released: string) => `g_other@${released}`],
  ['a commit the original doesn’t have', () => `g_harbour@${'a'.repeat(40)}`],
])('brings nothing when the copy names %s', async (_name, noted) => {
  const { original, bring, refs } = world(noted);
  expect(await bring(4)).toMatchObject({ ok: false, unrelated: true });
  expect(refs(original.directory)).toEqual(['refs/heads/main']);
});
