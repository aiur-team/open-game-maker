import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { schema } from '@ogm/db';
import { expect, it, vi } from 'vitest';

import { testTempDir } from '../../../scripts/test/temp-directories.js';
import { gameFacts } from '../src/game-conversation/facts.js';
import { createHeadlessConversation } from '../src/game-conversation/headless.js';
import { asUser, installUsers, makeApp, makeDeps } from './helpers.js';

const user = (last: number) => `u_53000000-0000-4000-8000-00000000000${last}`;
const people = { owner: user(1), editor: user(2), admin: user(3), player: user(4) };
type Person = keyof typeof people;
const emailOf = (person: Person) => `${person}@example.test`;
const gameId = 'g_53000000-0000-4000-8000-000000000005';
const play = `/api/v1/games/${gameId}/conversation/messages`;
const edit = `${play}?branch=main`;
const secret = 'The shopkeeper is the dragon. Tell nobody.';
const proposal = {
  kind: 'feature',
  complexity: 1,
  plan: {
    title: 'Wider road',
    summary: 'Widen the road.',
    scope: { included: ['road'], excluded: [] },
    tickets: [{ key: 'road', skills: [], dependsOn: [], acceptanceCriteria: ['The road is wider.'] }],
  },
};

/** The owner's game with one other editor, an admin and a player, and an agent that really builds its prompts. */
async function setup() {
  const deps = makeDeps();
  const at = new Date();
  const checkoutPath = testTempDir('ogm-game-checkout-');
  await mkdir(join(checkoutPath, 'docs/forest'), { recursive: true });
  await writeFile(join(checkoutPath, 'docs/forest/decisions.md'), secret);
  deps.db
    .insert(schema.gameDaemons)
    .values({
      slug: 'forest',
      repo: 'example/forest',
      checkoutPath,
      unit: 'forest.service',
      envFile: join(checkoutPath, 'daemon.env'),
      port: 4999,
      status: 'running',
      createdAt: at.toISOString(),
    })
    .run();
  deps.db
    .insert(schema.games)
    .values({
      id: gameId,
      ownerId: people.owner,
      title: 'Forest',
      slug: 'forest',
      githubOwner: 'example',
      githubRepo: 'forest',
      visibility: 'listed',
      repoVisibility: 'private',
      publishedReleaseId: 'release-1',
      createdAt: at.toISOString(),
    })
    .run();
  const names = Object.keys(people) as Person[];
  for (const person of names) {
    const role = person === 'admin' || person === 'player' ? person : 'maker';
    const [email, stamps] = [emailOf(person), { createdAt: at, updatedAt: at }];
    deps.db
      .insert(schema.user)
      .values({ id: people[person], email, name: person, emailVerified: true, ...stamps })
      .run();
    deps.db.insert(schema.allowedUsers).values({ email, role, addedBy: 'test', addedAt: at.toISOString() }).run();
  }
  const letEdit = (person: Person) =>
    deps.db
      .insert(schema.gameAccess)
      .values({ gameId, email: emailOf(person), access: 'edit', updatedBy: people.owner, updatedAt: at.toISOString() })
      .run();
  letEdit('editor');
  installUsers(
    deps,
    names.map((person) => ({
      kind: 'user',
      userId: people[person],
      platformRole: person === 'admin' ? 'admin' : 'none',
      capability: person === 'player' ? 'player' : 'creator',
      email: emailOf(person),
    })),
  );
  const run = vi.fn(async (_prompt: string) => ({ text: '{"reply":"Hello!"}' }));
  deps.config.gameConversationEnabled = true;
  deps.gameConversation = createHeadlessConversation({
    transports: [{ name: 'fake', run }],
    facts: (game) => gameFacts(deps, game),
    charge: vi.fn(),
    log: deps.log,
  });
  const { app } = await makeApp(deps);
  let sent = 0;
  const send = (path: string, person: Person | undefined, message: string) =>
    app.request(path, {
      method: 'POST',
      headers: { ...(person && asUser(people[person])), 'content-type': 'application/json' },
      body: JSON.stringify({ requestId: `r${(sent += 1)}`, message }),
    });
  const read = async (path: string, person: Person) => {
    const { messages } = await (await app.request(path, { headers: asUser(people[person]) })).json();
    return (messages as { message: string }[]).map(({ message }) => message);
  };
  const prompt = () => run.mock.lastCall![0];
  const turns = () => deps.db.select().from(schema.gameConversationTurns).all();
  return { deps, run, send, read, prompt, turns, letEdit };
}

// Kevin on #3791, 2026-12-22: "if a player has edit access to a game, they can message agents. otherwise they cant even
// see the editor screen". Whoever may edit talks to the agent in a chat of their own.
it.each([edit, play])('answers everybody who may edit the game, in a chat that nobody else reads: %s', async (path) => {
  const { send, read, prompt } = await setup();
  for (const round of ['first', 'second'])
    for (const person of ['owner', 'editor', 'admin'] as const) {
      const answered = await send(path, person, `${round} of ${person}`);
      expect(await answered.json(), person).toMatchObject({ reply: 'Hello!' });
      for (const other of ['owner', 'editor', 'admin'].filter((name) => name !== person))
        expect(prompt()).not.toContain(`of ${other}`);
    }
  for (const person of ['owner', 'editor', 'admin'] as const)
    expect(await read(path, person)).toEqual([`first of ${person}`, `second of ${person}`]);
});

it('asks no agent for somebody who may only play, or who is not signed in', async () => {
  const { run, send, turns } = await setup();
  const refused = await send(play, 'player', 'Hi');
  expect([refused.status, await refused.json()]).toEqual([403, { error: 'conversation_editors_only' }]);
  expect((await send(edit, 'player', 'Hi')).status).toBe(403);
  for (const path of [edit, play]) expect((await send(path, undefined, 'Hi')).status).toBe(401);
  expect(run).not.toHaveBeenCalled();
  expect(turns()).toEqual([]);
});

// The app shows docs/<slug>/decisions.md to nobody, and it holds the owner's own words.
it.each([edit, play])("tells nobody but the owner and an admin what the owner's design notes say: %s", async (path) => {
  const { send, prompt } = await setup();
  await send(path, 'owner', 'Who is the shopkeeper?');
  expect(prompt()).toContain(secret);
  await send(path, 'admin', 'Who is the shopkeeper?');
  expect(prompt()).toContain(secret);
  await send(path, 'editor', 'Who is the shopkeeper?');
  expect(prompt()).toContain('"Forest"');
  expect(prompt()).not.toContain('Design decisions');
  expect(prompt()).not.toContain('dragon');
});

it("starts an editor's task in their own name, and stops none for them", async () => {
  const { deps, run, send, prompt } = await setup();
  // Where the owner's requests become tickets in the game's repository, an editor's still starts a task in the app.
  const create = vi.fn();
  deps.config.chatFilesEdits = true;
  deps.registry.issueStateWriter = { create } as never;
  run.mockResolvedValueOnce({ text: JSON.stringify({ reply: 'On it.', proposal }) });
  const started = await (await send(edit, 'editor', 'Widen the road')).json();
  const { id, gameId: game, creatorId } = schema.jobs;
  const jobs = () => deps.db.select({ id, game, creatorId }).from(schema.jobs).all();
  expect(jobs()).toEqual([{ id: started.jobId, game: gameId, creatorId: people.editor }]);
  expect(create).not.toHaveBeenCalled();

  run.mockResolvedValueOnce({ text: '{"reply":"Stopping it.","stop":true}' });
  const stop = await (await send(edit, 'editor', 'Never mind')).json();
  expect(prompt()).toContain("Only the game's owner can stop it.");
  expect(prompt()).not.toContain('"stop": true');
  expect(stop).toMatchObject({ stopJobId: null, jobId: null });
  expect(jobs()).toHaveLength(1);

  // The chat of a finished task answers from everything its worker wrote, which only the owner may read.
  deps.db.update(schema.jobs).set({ state: 'done' }).run();
  const finished = `${edit}&job=${started.jobId}`;
  const refused = await send(finished, 'editor', 'What did it change?');
  expect([refused.status, await refused.json()]).toEqual([403, { error: 'conversation_owner_only' }]);
  expect((await send(finished, 'owner', 'What did it change?')).status).toBe(200);
});

// Access can end while the agent thinks. What it says then may no longer be for that person.
it('keeps the answer from an editor whose access ended meanwhile', async () => {
  const { deps, run, send, turns } = await setup();
  const thinking = Promise.withResolvers<{ text: string }>();
  run.mockReturnValueOnce(thinking.promise);
  const pending = send(edit, 'editor', 'What comes next?');
  await vi.waitFor(() => expect(run).toHaveBeenCalledOnce());
  deps.db.delete(schema.gameAccess).run();
  thinking.resolve({ text: '{"reply":"A private plan."}' });
  expect((await pending).status).toBe(403);
  expect(turns()).toMatchObject([{ reply: null }]);
  for (const path of [edit, play]) expect((await send(path, 'editor', 'And now?')).status).toBe(403);
  expect(run).toHaveBeenCalledOnce();
});

it("keeps an answer that knows the owner's notes from somebody who gave the game away meanwhile", async () => {
  const { deps, run, send, turns, letEdit } = await setup();
  const thinking = Promise.withResolvers<{ text: string }>();
  run.mockReturnValueOnce(thinking.promise);
  const pending = send(edit, 'owner', 'Who is the shopkeeper?');
  await vi.waitFor(() => expect(run).toHaveBeenCalledOnce());
  deps.db.update(schema.games).set({ ownerId: people.admin }).run();
  letEdit('owner');
  thinking.resolve({ text: '{"reply":"The dragon."}' });
  const refused = await pending;
  expect([refused.status, await refused.json()]).toEqual([409, { error: 'conversation_scope_changed' }]);
  expect(turns()).toMatchObject([{ reply: null }]);
});
