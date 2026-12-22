import { schema } from '@ogm/db';
import { eq } from 'drizzle-orm';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { currentPublishedBuild, recentlySupersededBuild } from '../src/artifacts/published.js';
import { FsBaseDocSource } from '../src/design/base-doc.js';
import { appendTransaction, resolveBranch } from '../src/design/store.js';
import { recordFailedRelease } from '../src/releases/release-check-store.js';
import { setReleaseRuntime } from '../src/releases/routes.js';
import { asUser, installUsers, makeApp, type TestUser } from './helpers.js';
import { makeUpload } from './operator/release-check-fixture.js';
import { ids, setup } from './release-fixtures.js';

/* #3731: every publish moves main to the new version first and releases it after the checks. When the release is
 * refused, main keeps the new version: players must stay on the last released one, on every way into the game. */
const people = {
  admin: { platformRole: 'admin', capability: 'creator' },
  maker: { platformRole: 'none', capability: 'creator' },
  member: { platformRole: 'none', capability: 'player' },
  guest: { platformRole: 'none', capability: 'player' },
  hidden: { platformRole: 'none', capability: 'player' },
  qa: { platformRole: 'qa', capability: 'creator' },
} as const;
const accounts = Object.entries(people).map(([name, access]): TestUser => ({
  kind: 'user',
  userId: `u-${name}`,
  email: `${name}@example.test`,
  displayName: name,
  ...access,
}));
const signedIn = (id: string) => ({ ...asUser(id), authorization: `Bearer ${id}-token` });
const visitors: Record<string, Record<string, string>> = {
  'signed out': {},
  'a member': signedIn('u-member'),
  'a member the game is shared with': signedIn('u-guest'),
  'a member the game is hidden from': signedIn('u-hidden'),
  'another creator': signedIn('u-maker'),
  'the owner': signedIn(ids.user),
  'an admin': signedIn('u-admin'),
};
const editors = ['the owner', 'an admin'];
const HOUR = 60 * 60_000;
type GameChange = Partial<typeof schema.games.$inferInsert>;
type Answer = {
  id?: string;
  buildId?: string;
  releaseId?: string;
  rev?: number;
  doc?: { globals: Record<string, unknown> };
  snapshotPermit?: string;
  error?: string;
  url?: string;
};

async function releasedGame() {
  const clock = { now: Date.parse('2026-11-01T12:00:00.000Z') };
  const { deps, runtime } = setup({ now: () => new Date(clock.now) });
  const checkRights = vi.fn<typeof runtime.checkRights>(async () => []);
  setReleaseRuntime(deps, { ...runtime, checkRights, source: new FsBaseDocSource(deps.config.gamesRoot) });
  deps.config.playTokenSecret = 'play-token-secret-of-at-least-32-bytes';
  installUsers(deps, accounts);
  const account = deps.sqlite.prepare(
    'INSERT INTO user (id, name, email, email_verified, created_at, updated_at) VALUES (?, ?, ?, 1, 0, 0)',
  );
  const session = deps.sqlite.prepare(
    'INSERT INTO session (id, user_id, token, expires_at, created_at, updated_at) VALUES (?, ?, ?, ?, 0, 0)',
  );
  for (const { userId: id, email } of [...accounts, { userId: ids.user, email: 'creator@example.test' }]) {
    account.run(id, id, email);
    session.run(`${id}-session`, id, `${id}-token`, Date.now() + HOUR);
  }
  const share = deps.sqlite.prepare(
    "INSERT INTO game_access (game_id, email, access, updated_by, updated_at) VALUES (?, ?, ?, 'test', '2026-11-01T00:00:00.000Z')",
  );
  share.run(ids.game, 'guest@example.test', 'play');
  share.run(ids.game, 'hidden@example.test', 'hide');
  const change = (values: GameChange) =>
    deps.db.update(schema.games).set(values).where(eq(schema.games.id, ids.game)).run();
  change({ visibility: 'listed', releaseState: 'released' });
  const { app } = await makeApp(deps);
  const upload = makeUpload(deps, app);
  const released = (await upload('a'.repeat(40))).buildId;
  /** Install a newer version. Its release is refused, unless the game is private: then nobody asks for one. */
  const refuse = async (status = 422) => {
    checkRights.mockResolvedValueOnce([{ code: 'rights', detail: 'not allowed' }] as never);
    await upload('b'.repeat(40), false, status);
    return resolveBranch(deps.sqlite, ids.game, 'main').latestBuildId!;
  };
  const ask = async (name: string, path: string, json?: unknown) => {
    const response = await app.request(path.startsWith('/api') ? path : `/api/v1/games/${ids.game}${path}`, {
      headers: { ...(visitors[name] ?? signedIn(name)), 'content-type': 'application/json' },
      ...(json ? { method: 'POST', body: JSON.stringify(json) } : {}),
    });
    return { status: response.status, body: (await response.json().catch(() => ({}))) as Answer };
  };
  return { deps, clock, change, upload, released, refuse, ask };
}
type World = Awaited<ReturnType<typeof releasedGame>>;

/** Save a change to main's design without publishing it. */
function editDesign({ deps }: World) {
  const main = resolveBranch(deps.sqlite, ids.game, 'main');
  appendTransaction(deps.sqlite, {
    gameId: ids.game,
    branchId: main.id,
    baseRev: main.headRev,
    leaseToken: 0,
    actor: ids.user,
    kind: 'system',
    label: 'Tune gravity',
    baseBuildId: main.latestBuildId!,
    commands: [{ op: 'set', control: 'world.gravity', targets: 'global', value: 3 }],
    patches: [{ op: 'replace', path: ['globals', 'world.gravity'], value: 3 }],
    inverse: [{ op: 'replace', path: ['globals', 'world.gravity'], value: 1 }],
  });
}

/** The requests the app makes when somebody opens the game from the games list or through a link to it. */
async function open({ ask }: World, name: string, from: 'the games list' | 'a link') {
  if (from === 'a link' && editors.includes(name)) return ask(name, '/branches/main/design');
  const live = await ask(name, '/published');
  if (live.status === 404) return ask(name, '/branches/main/design');
  if (live.status !== 200) return live;
  const release = from === 'a link' ? '' : `?release=${live.body.releaseId}`;
  return ask(name, `/builds/${live.body.buildId}/design${release}`);
}

const every = (status: number) => ({ design: status, files: status, token: status, scenes: status, source: status });
const answers = async ({ ask }: World, name: string, build: string) => ({
  design: (await ask(name, `/builds/${build}/design`)).status,
  files: (await ask(name, '/api/v1/artifacts/access', { gameId: ids.game, buildId: build })).status,
  token: (await ask(name, '/play-token', { buildId: build })).status,
  scenes: (await ask(name, `/scene-access?build=${build}`)).status,
  source: (await ask(name, `/builds/${build}/provenance`)).status,
});

afterEach(() => vi.unstubAllGlobals());

describe('after a refused release', () => {
  it.each([
    {
      game: 'a public game',
      set: { releaseState: 'released' as const },
      publish: 422,
      member: 'released',
      guest: 'released',
      fromList: 'released',
    },
    {
      game: 'a game that is coming soon',
      set: { releaseState: 'coming_soon' as const },
      publish: 422,
      member: 403,
      guest: 'released',
      fromList: 'released',
    },
    // A private game's versions reach the people it is shared with without a release.
    {
      game: 'a private game',
      set: { visibility: 'private' as const },
      publish: 201,
      member: 404,
      guest: 'newest',
      fromList: 'newest',
    },
  ])('opens the right version of $game', async ({ set, publish, member, guest, fromList }) => {
    const world = await releasedGame();
    world.change(set);
    const refused = await world.refuse(publish);
    expect(refused).not.toBe(world.released);
    const opened = async (from: 'the games list' | 'a link') => {
      const versions: Record<string, unknown> = {};
      for (const name of Object.keys(visitors)) {
        const { status, body } = await open(world, name, from);
        versions[name] = status !== 200 ? status : body.buildId === refused ? 'newest' : 'released';
      }
      return versions;
    };
    const players = {
      'signed out': 401,
      'a member': member,
      'a member the game is shared with': guest,
      'a member the game is hidden from': 403,
      'another creator': member,
    };
    expect(await opened('the games list')).toEqual({ ...players, 'the owner': fromList, 'an admin': fromList });
    expect(await opened('a link')).toEqual({ ...players, 'the owner': 'newest', 'an admin': 'newest' });
  });

  it('gives players everything of the released version and nothing of the refused one', async () => {
    const world = await releasedGame();
    const refused = await world.refuse();
    for (const name of ['a member', 'a member the game is shared with', 'another creator']) {
      expect([name, await answers(world, name, world.released)]).toEqual([name, every(200)]);
      const closed = name === 'another creator' ? { ...every(404), design: 403 } : every(404);
      expect([name, await answers(world, name, refused)]).toEqual([name, closed]);
      const room = await world.ask(name, '/rooms', { branchId: 'main', buildId: refused, initialPhase: 'playing' });
      expect([room.status, room.body.error]).toEqual([409, 'room_build_unavailable']);
    }
  });

  it('leaves the refused version open to the people who work on the game', async () => {
    const world = await releasedGame();
    const refused = await world.refuse();
    world.deps.reviewPlayGate = () => ({ state: 'pass' });
    let rooms = 0;
    vi.stubGlobal('fetch', async () => Response.json({ roomId: `room_${++rooms}` }));
    for (const name of editors) {
      expect([name, await answers(world, name, refused)]).toEqual([name, every(200)]);
      const room = await world.ask(name, '/rooms', { branchId: 'main', buildId: refused, initialPhase: 'playing' });
      expect([name, room.status]).toEqual([name, 201]);
      const link = encodeURIComponent(`${world.deps.config.appOrigin}/g/${ids.game}`);
      const review = await world.ask(name, `/review-play-check?url=${link}`);
      expect([name, review.body.url]).toEqual([name, expect.stringContaining(`build=${refused}`)]);
    }
    // The host's play check opens it with this account.
    expect((await world.ask('u-qa', `/scenes?build=${refused}`)).status).toBe(200);
    expect((await world.ask('a member', `/scenes?build=${refused}`)).status).toBe(404);
  });

  it('keeps a private game’s newest version open to the people it is shared with, and to nobody else', async () => {
    const world = await releasedGame();
    world.change({ visibility: 'private' });
    const newest = await world.refuse(201);
    expect(await answers(world, 'a member the game is shared with', newest)).toEqual(every(200));
    for (const name of ['a member', 'another creator'])
      for (const build of [newest, world.released])
        expect([name, await answers(world, name, build)]).toEqual([name, every(404)]);
  });
});

describe('the version players have', () => {
  it.each(['released' as const, 'coming_soon' as const])(
    'keeps an open %s game’s files for a while after the next release, however old the refused one is',
    async (releaseState) => {
      const { deps, clock, change, refuse, released, upload } = await releasedGame();
      change({ releaseState });
      const keeps = (build: string) => recentlySupersededBuild(deps, ids.game, build, clock.now);
      clock.now += HOUR;
      const refused = await refuse();
      clock.now += 3 * HOUR;
      expect(currentPublishedBuild(deps, ids.game)).toBe(released);
      const next = await upload('c'.repeat(40));
      expect(next.publishResult).toBe('published');
      expect(currentPublishedBuild(deps, ids.game)).toBe(next.buildId);
      clock.now += HOUR;
      expect(keeps(released)).toBe(true);
      clock.now += 2 * HOUR;
      expect(keeps(released)).toBe(false);
      expect(keeps(refused)).toBe(false);
    },
  );

  it('closes a version at once when its owner goes back to an earlier one, with a refused one after it', async () => {
    const { deps, clock, ask, refuse, released, upload } = await releasedGame();
    const first = deps.db.select().from(schema.releases).get()!;
    clock.now += HOUR;
    const second = (await upload('c'.repeat(40))).buildId;
    clock.now += HOUR;
    await refuse();
    expect((await ask('the owner', '/rollback', { releaseId: first.id })).status).toBe(201);
    expect(currentPublishedBuild(deps, ids.game)).toBe(released);
    expect(recentlySupersededBuild(deps, ids.game, second, clock.now)).toBe(false);
  });

  it('falls back to main when the live release itself was marked as failed', async () => {
    const { deps, refuse, released } = await releasedGame();
    const refused = await refuse();
    const release = deps.db.select().from(schema.releases).get()!;
    recordFailedRelease(deps, release.id, released, 'hash');
    expect(currentPublishedBuild(deps, ids.game)).toBe(refused);
  });
});

describe('a public game with unpublished design changes', () => {
  it('shows them to people who can edit it, never to players', async () => {
    const world = await releasedGame();
    editDesign(world);
    const gravity = async (name: string, from: 'the games list' | 'a link') =>
      (await open(world, name, from)).body.doc?.globals['world.gravity'];
    for (const name of ['a member', 'a member the game is shared with', 'another creator']) {
      expect([name, await gravity(name, 'the games list')]).toEqual([name, undefined]);
      expect([name, await gravity(name, 'a link')]).toEqual([name, undefined]);
      const main = await world.ask(name, '/branches/main/design');
      expect([name, main.status, main.body.rev, main.body.doc?.globals]).toEqual([name, 200, 1, {}]);
      expect((await world.ask(name, '/branches/main/design?rev=1')).status).toBe(403);
    }
    for (const name of editors) expect([name, await gravity(name, 'a link')]).toEqual([name, 3]);
  });
});

describe('a shared moment', () => {
  const capture = async ({ ask, deps }: World, name: string, opened: Awaited<ReturnType<typeof open>>) => {
    const { rev, doc, buildId, snapshotPermit } = opened.body;
    const saved = await ask(name, '/snapshots', {
      buildId,
      name: 'Moment',
      save: { saveSchemaVersion: 1, data: { room: 'door' } },
      [editors.includes(name) ? 'editorDesign' : 'playingDesign']: { rev, doc, buildId },
      ...(snapshotPermit ? { snapshotPermit } : {}),
    });
    expect([name, saved.status]).toEqual([name, 201]);
    const { open: isOpen, release } = deps.sqlite
      .prepare('SELECT playable_public AS open, playable_release_id AS release FROM play_snapshots WHERE id = ?')
      .get(saved.body.id) as { open: number; release: string | null };
    return { open: isOpen === 1, ofRelease: release !== null };
  };
  const withoutPermit = ({ status, body }: Awaited<ReturnType<typeof open>>) => ({
    status,
    body: { ...body, snapshotPermit: undefined },
  });

  it('opens for others when it was taken on the released version, and stays with editors on the refused one', async () => {
    const world = await releasedGame();
    await world.refuse();
    for (const name of ['a member', 'another creator', 'the owner', 'an admin']) {
      const fromList = await open(world, name, 'the games list');
      expect(fromList.body.snapshotPermit).toEqual(expect.any(String));
      for (const opened of [fromList, withoutPermit(fromList)])
        expect([name, await capture(world, name, opened)]).toEqual([name, { open: true, ofRelease: true }]);
    }
    for (const name of editors) {
      const refused = await open(world, name, 'a link');
      expect([name, await capture(world, name, refused)]).toEqual([name, { open: false, ofRelease: false }]);
    }
  });

  it('still lets an editor share unpublished changes on the version players have', async () => {
    const world = await releasedGame();
    editDesign(world);
    for (const name of editors) {
      const opened = await open(world, name, 'a link');
      for (const moment of [opened, withoutPermit(opened)])
        expect([name, await capture(world, name, moment)]).toEqual([name, { open: true, ofRelease: false }]);
    }
  });
});
