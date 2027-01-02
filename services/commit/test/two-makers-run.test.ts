import { expect, it } from 'vitest';

import { actionsOn, code, firstFiles, orderOf, type Actions, type Game, type Plan } from './two-makers-actions.js';
import type { LocalGitHub } from './two-makers-github.js';
import { MAKERS, studioOnThisMachine } from './two-makers-world.js';

/*
 * Copy, offer and merge with the real API and the real commit service, and git repositories on this machine in place of
 * GitHub (#5220). Every step compares what the app says with what the repositories hold.
 */
type How = 'with the history' | 'from one commit';
type State = { gravity: number; wind: number; scene: number; jump: number; sky: string };
type Studio = { studio: Actions; github: LocalGitHub };
type Sent = Awaited<ReturnType<Actions['offer']>>;
type Pair = { original: Game; copy: Game };
/** What the original's owner keeps of their own where both changed the same. */
type Keeps = 'value' | 'scene';
/** What an offer has to hold: the changes of the copy after the commit `since`. */
type Expected = { since: string; values: number; scene: number };

const text = (value: unknown) => JSON.stringify(value);

/**
 * Compares each side with what has to be there, and names the one that is wrong. With `sent`, what the app asked to be
 * committed tells whether a wrong commit is its own fault or the commit service's.
 */
function check(
  step: string,
  expected: { app: unknown; repository: unknown },
  app: unknown,
  repository: unknown,
  sent?: { value: unknown },
) {
  const wrong: string[] = [];
  if (text(app) !== text(expected.app)) wrong.push(`the app is wrong, expected ${text(expected.app)}`);
  if (text(repository) !== text(expected.repository)) {
    const side = !sent ? 'repository' : text(sent.value) === text(expected.repository) ? 'commit service' : 'app';
    const why = sent ? `: the app sent ${text(sent.value)}` : '';
    wrong.push(`the ${side} is wrong, expected ${text(expected.repository)} in the repository${why}`);
  }
  if (wrong.length)
    expect.fail(`${step}: ${wrong.join('; ')}. App says ${text(app)}, repository holds ${text(repository)}`);
}
const both = (value: unknown) => ({ app: value, repository: value });

/** For what nobody knows before, such as an id: the two have to say the same. */
function agree(step: string, app: unknown, repository: unknown) {
  if (text(app) !== text(repository))
    expect.fail(`${step}: app says ${text(app)}, repository holds ${text(repository)}`);
}

/** `inGit` is what main still has of the values: a value that was changed in the app reaches it with a release. */
async function compare(
  { studio, github }: Studio,
  step: string,
  game: Game,
  state: State,
  inGit: Partial<Pick<State, 'gravity' | 'wind'>> = {},
) {
  const [{ doc }, scene, source] = [await studio.design(game), await studio.sceneOf(game), await studio.source(game)];
  const held = { ...state, ...inGit };
  const values = studio.valuesIn(game, 'main');
  for (const name of ['gravity', 'wind'] as const) {
    const key = `world.${name}` as const;
    check(
      `${step}: ${name}`,
      { app: state[name], repository: held[name] },
      doc.globals[key],
      values[key],
      step === 'release' ? { value: studio.sentRelease(game)?.[key] ?? null } : undefined,
    );
  }
  const head = studio.sceneIn(game, 'main');
  check(
    `${step}: scene`,
    both(state.scene),
    orderOf(scene),
    orderOf(head),
    step === 'copy' ? undefined : { value: studio.sentScene(game) },
  );
  agree(`${step}: whole scene`, { rev: scene.rev, doc: scene.doc }, head);
  check(`${step}: code`, both(code(state.jump, state.sky)), source.code, studio.codeIn(game, 'main'));
  const { git, branch } = github.at(game.repository);
  const files = git(['ls-tree', '-r', 'main']).split('\n');
  agree(`${step}: commit of main`, source.commit, branch('main'));
  agree(`${step}: files`, source.files, files.map((entry) => entry.replace(/^\d+ blob (\w+)\t/u, '$1 ')).sort());
}

async function release(at: Studio, game: Game, state: State) {
  const { version } = await at.studio.publish(game);
  const tags = at.github.at(game.repository).git(['tag', '--merged', 'main', '--sort=version:refname']).split('\n');
  agree('release: version', version, tags.at(-1)?.split('/v')[1]);
  await compare(at, 'release', game, state);
}

async function copied(at: Studio, original: Game, owner: Game['owner'], state: State, how: How): Promise<Game> {
  const copy = await at.studio.copy(original, owner, `${original.repository} again`);
  await compare(at, 'copy', copy, state);
  const commitsOf = ({ repository }: Game) => at.github.at(repository).git(['rev-list', 'main']).split('\n');
  const [first, ...past] = commitsOf(copy);
  const expected = how === 'with the history' ? commitsOf(original) : [];
  if (text(past) !== text(expected))
    expect.fail(`copy: the repository is wrong: before ${first} it holds ${text(past)}, expected ${text(expected)}`);
  return copy;
}

/** What the owner is shown of an offer, and what both repositories hold of it. */
async function offered(
  { studio, github }: Studio,
  step: string,
  { original, copy }: Pair,
  state: State,
  { since, values, scene }: Expected,
) {
  const sent = await studio.offer(copy, step);
  const [there, here] = [github.at(original.repository), github.at(copy.repository)];
  const arrived = `refs/ogm/offer/${sent.id}`;
  agree(`${step}: commit`, sent.commit, there.git(['rev-parse', arrived]));
  /* A copy that started from one commit has a commit of its own for it, and notes which. */
  const own = here.git(['rev-parse', `offer/${sent.id}`]);
  const known = own === sent.commit ? own : here.git(['rev-parse', `refs/ogm/offered/${sent.commit}`]);
  agree(`${step}: commit in the copy`, known, own);
  const files = (git: typeof here.git, ref: string) => git(['ls-tree', '-r', ref]);
  if (files(here.git, own) !== files(there.git, arrived))
    expect.fail(`${step}: the repository of the original is wrong: it holds other files than were offered`);
  const [waits] = (await studio.waiting(original)).filter(({ id }) => id === sent.id);
  for (const [who, contents] of [
    ['copier', sent.shown],
    ['owner', waits?.contents],
  ] as const) {
    const changed = here.git(['diff', '--name-only', since, 'main', '--', 'src']).split('\n');
    agree(`${step}: code, shown to the ${who}`, contents?.code.files, changed);
    const subjects = here.git(['log', '--format=%s', `${since}..main`]).split('\n');
    agree(
      `${step}: history, shown to the ${who}`,
      contents?.history?.commits.map((c) => c.subject).sort(),
      subjects.sort(),
    );
    const scenes = here.git(['diff', '--name-only', since, 'main', '--', 'scenes']) ? 1 : 0;
    check(`${step}: scenes, shown to the ${who}`, both(scene), contents?.saved.length, scenes);
    if (contents?.values !== values)
      expect.fail(`${step}: the app is wrong: it shows the ${who} ${contents?.values} values, expected ${values}`);
  }
  const { doc } = await studio.design(copy);
  for (const name of ['gravity', 'wind'] as const) {
    const key = `world.${name}` as const;
    const sent = { value: studio.sentOffer(original)?.[key] };
    check(`${step}: ${name}`, both(state[name]), doc.globals[key], studio.valuesIn(original, arrived)[key], sent);
  }
  agree(`${step}: scene`, orderOf(await studio.sceneOf(copy)), orderOf(studio.sceneIn(original, arrived)));
  check(
    `${step}: code`,
    both(code(state.jump, state.sky)),
    (await studio.source(copy)).code,
    studio.codeIn(original, arrived),
  );
  return sent;
}

/** The version that the offer came into, and then main. Main asks nothing that was already answered. */
async function merged(at: Studio, original: Game, plan: Plan, state: State, inGit: Partial<State>) {
  const { studio, github } = at;
  const version = plan.targetBranchId;
  const ref = studio.refOf(version);
  await studio.land(original, plan);
  const { doc } = await studio.design(original, version);
  for (const name of ['gravity', 'wind'] as const) {
    const key = `world.${name}` as const;
    check(`version: ${name}`, both(state[name]), doc.globals[key], studio.valuesIn(original, ref)[key]);
  }
  const merge = await studio.mergeIntoMain(original, version);
  const questions = merge.conflicts.map(({ path }) => path);
  if (questions.length) expect.fail(`merge: the app is wrong: it asks again about ${text(questions)}`);
  agree('merge: commit of the version', merge.carries?.sha, github.at(original.repository).git(['rev-parse', ref]));
  const { carries } = await studio.land(original, merge);
  const { git } = github.at(original.repository);
  agree('merge: commit on main', carries?.onMain, git(['rev-list', '-1', '--merges', '--first-parent', 'main']));
  await compare(at, 'merge', original, state, inGit);
}

/** What the plan asks, with both answers as the repositories and the app have them. */
function asks(at: Studio, original: Game, sent: Sent, plan: Plan, expected: string[]) {
  const asked = plan.conflicts.map(({ path }) => path).sort();
  if (text(asked) !== text(expected))
    expect.fail(`take: the app is wrong: it asks about ${text(asked)}, expected ${text(expected)}`);
  const value = plan.conflicts.find(({ saved }) => !saved);
  const held = at.studio.valuesIn(original, `refs/ogm/offer/${sent.id}`)['world.gravity'];
  if (typeof value?.ours === 'object') agree('take: gravity that was offered', value.ours.after, held);
}

/** Two offers of a copy: one with a conflict, and one that has only what came after it. */
async function round(at: Studio, pair: Pair, start: State, keeps: Keeps): Promise<State> {
  const { studio, github } = at;
  const { original, copy } = pair;
  const inCopy = github.at(copy.repository);
  /* The copy's own first commit is not in an original whose history it has. */
  const began = inCopy.git(['rev-list', '--max-parents=1', '--grep=^Forked-From: ', 'main']).split('\n')[0]!;
  const parents = inCopy.git(['rev-list', '--parents', '-1', began]).split(' ');
  const copyStart = parents[1] ?? began;

  const mine = { ...start, gravity: start.gravity + 1, scene: start.scene + 1, jump: start.jump + 1 };
  await studio.setValue(copy, 'world.gravity', mine.gravity);
  await studio.setScene(copy, mine.scene);
  await studio.setCode(copy, code(mine.jump, mine.sky));
  await studio.build(copy);
  await compare(at, 'change', copy, mine, { gravity: start.gravity });

  const theirs = { ...start, gravity: start.gravity + 2, scene: start.scene + 2, sky: `${start.sky}der` };
  await studio.setValue(original, 'world.gravity', theirs.gravity);
  await studio.setScene(original, theirs.scene);
  await studio.setCode(original, code(theirs.jump, theirs.sky));
  await compare(at, 'change of the original', original, theirs, { gravity: start.gravity });

  const sent = await offered(at, 'first offer', pair, mine, { since: copyStart, values: 1, scene: 1 });
  const offeredAt = inCopy.branch('main');
  const plan = await studio.take(original, sent.id);
  asks(at, original, sent, plan, ['/globals/world.gravity', '/saved/scene/scene-1']);
  await compare(at, 'take', original, theirs, { gravity: start.gravity });
  for (const { id, saved } of plan.conflicts)
    await studio.settle(original, plan, id, (saved ? 'scene' : 'value') === keeps ? 'theirs' : 'ours');
  const now = {
    ...theirs,
    gravity: keeps === 'value' ? theirs.gravity : mine.gravity,
    scene: keeps === 'scene' ? theirs.scene : mine.scene,
    jump: mine.jump,
  };
  await merged(at, original, plan, now, { gravity: start.gravity });
  await release(at, original, now);

  const later = { ...mine, wind: start.wind + 1, jump: mine.jump + 1 };
  await studio.setValue(copy, 'world.wind', later.wind);
  await studio.setCode(copy, code(later.jump, later.sky));
  await studio.build(copy);
  const again = await offered(at, 'second offer', pair, later, { since: offeredAt, values: 1, scene: 0 });
  const second = await studio.take(original, again.id);
  asks(at, original, again, second, []);
  const end = { ...now, wind: later.wind, jump: later.jump };
  await merged(at, original, second, end, { wind: start.wind });
  await release(at, original, end);
  return later;
}

it.each<How>(['with the history', 'from one commit'])(
  'two makers copy, offer and merge: %s',
  async (how) => {
    const machine = await studioOnThisMachine();
    const studio = actionsOn(machine);
    const at = { studio, github: machine.github };
    const [one, two] = MAKERS;
    /* A past with somebody's own name in it doesn't travel: the copy starts from one commit then. */
    const byHand = (game: Game) => {
      if (how === 'from one commit') at.github.push(game.repository, { 'notes.txt': `${game.id}\n` }, 'person');
    };

    const start: State = { gravity: 5, wind: 1, scene: 1, jump: 1, sky: 'red' };
    at.github.start('harbour', firstFiles(start.gravity, start.wind, code(start.jump, start.sky)));
    const original = studio.register(one, 'harbour');
    await studio.build(original);
    await studio.newScene(original);
    await studio.setScene(original, start.scene);
    byHand(original);
    await release(at, original, start);
    const copy = await copied(at, original, two, start, how);
    const state = await round(at, { original, copy }, start, 'value');

    /* An offer goes only from a copy to its original, so for the other direction the first maker copies the copy. */
    byHand(copy);
    await release(at, copy, state);
    /*
     * A copy's editor opens the build of the release, which lacks the values that were changed after it was built
     * (two-makers-released-value.test.ts). The build of this second release has them.
     */
    await release(at, copy, state);
    await studio.list(copy);
    const back = await copied(at, copy, one, state, how);
    await round(at, { original: copy, copy: back }, state, 'scene');
  },
  60_000,
);
