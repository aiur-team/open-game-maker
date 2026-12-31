import { expect, it } from 'vitest';

import { OFFER, WELL, design, offerWorld, text } from './offer-fixture.js';

const KEY = `ghp_${'a1B2'.repeat(9)}`;
const PERSON = 'Robin Outside';
const TAKEN = 'branch/b_01KDTAKEN';

/** A copy whose maker pushed with git of their own, and took out again what should never have been in it. */
function world() {
  const fixture = offerWorld();
  const { original, copy, run } = fixture;
  const push = (message: string, files: Record<string, string | null>) => {
    const sha = copy.commit(files);
    copy.git(['config', 'user.name', PERSON]);
    copy.git(['config', 'user.email', 'robin@outside.example']);
    copy.git(['commit', '-q', '--amend', '--reset-author', '-m', message]);
    return { before: sha, blob: (path: string) => copy.git(['rev-parse', `HEAD:${path}`]) };
  };
  const compare = (sha: string) =>
    run({
      ...{ kind: 'compare_offer', gameId: 'g_harbour', copyId: 'g_copy', offer: OFFER },
      ...{ sha, from: original.branch('main') },
    });
  const take = async (sha: string, branch = TAKEN) => {
    const result = await run({
      ...{ kind: 'save_version', gameId: 'g_harbour', branch, from: original.branch('main') },
      ...{ design: JSON.stringify(design(4)), taken: { sha, keep: [] } },
    });
    if (!result.ok) throw new Error(JSON.stringify(result));
    return result.sha;
  };
  const land = async (sha: string) => {
    const result = await run({ kind: 'land_offer', gameId: 'g_harbour', sha });
    if (!result.ok) throw new Error(JSON.stringify(result));
    original.git(['reset', '-q', '--hard']);
    return result.sha;
  };
  const has = (object: string) => {
    try {
      original.git(['cat-file', '-e', object]);
      return true;
    } catch {
      return false;
    }
  };
  const people = () => original.git(['log', '--all', '--format=%an %ae %cn %ce %B']);
  return { ...fixture, push, compare, take, land, has, people };
}

it.each(['private', 'public'] as const)('brings nothing of the copy’s past into a %s original', async (visibility) => {
  const { original, copy, games, brought, compare, take, land, has, people, push } = world();
  games.g_harbour!.visibility = visibility;
  const key = push('a key', { 'src/key.js': `export const key = '${KEY}';\n` }).blob('src/key.js');
  const paid = push('a paid model', { 'assets/paid.glb': 'glTF paid original' }).blob('assets/paid.glb');
  const flow = push('a workflow', { '.github/workflows/mine.yml': 'on: push\n' }).blob('.github/workflows/mine.yml');
  push(`Robin's cleaning up`, { 'src/key.js': null, 'assets/paid.glb': null, 'src/new.js': 'new\n' });
  const past = copy.git(['log', '--format=%H', `--author=${PERSON}`]).split('\n');

  const sha = await brought(4);
  expect(await compare(sha)).toMatchObject({ ok: true });
  expect(original.git(['rev-list', `refs/ogm/${OFFER}`, '--not', 'main'])).toBe(sha);
  await land(await take(sha));
  expect(original.text('main', 'src/new.js')).toBe('new\n');
  expect([key, paid, flow, ...past].filter(has)).toEqual([]);
  expect(people()).not.toMatch(/robin|outside/iu);
});

it('refuses what the original may not hold before anything of it arrives', async () => {
  const { original, copy, games, bring, has, push, refs } = world();
  const key = push('a key', { 'src/key.js': `export const key = '${KEY}';\n` }).blob('src/key.js');
  for (const visibility of ['private', 'public'] as const) {
    games.g_harbour!.visibility = visibility;
    const result = await bring(4);
    expect(result).toMatchObject({ ok: false, verdict: { reasons: [{ path: 'src/key.js' }] } });
    expect(JSON.stringify(result)).not.toContain(KEY);
  }
  expect(has(key)).toBe(false);
  expect([refs(original.directory), refs(copy.directory)]).toEqual([['refs/heads/main'], ['refs/heads/main']]);
});

it('checks an offer that waited again with the rules of the day it is taken', async () => {
  const { original, games, brought, compare, refs, copy } = world();
  games.g_harbour!.visibility = 'public';
  const sha = await brought(4);
  /* The copy moves on, and its maker even pushes to the branch of the offer. */
  copy.git(['checkout', '-q', OFFER]);
  const later = copy.commit({ 'src/later.js': 'later\n' });
  copy.git(['checkout', '-q', 'main']);
  copy.commit({ [WELL]: '{"rev":9}\n' });
  expect(await compare(sha)).toMatchObject({ ok: true, sha });
  expect(original.git(['rev-parse', `refs/ogm/${OFFER}`])).toBe(sha);
  expect(original.git(['rev-list', '--all'])).not.toContain(later);
  expect(refs(original.directory)).toEqual(['refs/heads/main', `refs/ogm/${OFFER}`]);
});

it('takes the commit that was sent, whatever the copy does afterwards', async () => {
  const { original, copy, brought, take, land } = world();
  copy.commit({ [WELL]: '{"rev":2}\n' });
  const sha = await brought(4);
  copy.commit({ [WELL]: '{"rev":3}\n', 'src/later.js': 'later\n' });
  await land(await take(sha));
  expect(original.text('main', WELL)).toBe('{"rev":2}\n');
  expect(original.git(['ls-tree', '-r', '--name-only', 'main'])).not.toContain('later.js');
});

it('goes on from the last offer that was taken, so its owner decides nothing twice', async () => {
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
