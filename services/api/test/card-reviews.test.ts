import { mkdirSync, mkdtempSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createWorkEventLog } from '@ogm/builder';
import type { WorkFacts, WorkRef, WorkRunner } from '@ogm/contracts';
import sharp from 'sharp';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { answerText, cardCommand, cardOptions, type CardFile } from '../src/card-reviews/card.js';
import { deliverCardDismissals } from '../src/card-reviews/dismissal.js';
import { cardMediaTiming } from '../src/card-reviews/scan.js';
import { asUser, installUsers, makeApp, makeDeps } from './helpers.js';

// Kevin reviews worker rounds in the Claude-app relay today; the in-app Reviews screen must show the same `card.json`
// rounds and deliver his picks to the ticket's worker without aiur (#3441).
const ids = {
  owner: 'u_34410000-0000-4000-8000-000000000001',
  other: 'u_34410000-0000-4000-8000-000000000002',
};

const png = (width: number, height: number) =>
  sharp({ create: { width, height, channels: 3, background: '#336699' } })
    .png()
    .toBuffer();

function card(dir: string, folder: string, value: unknown, ageDays = 0) {
  mkdirSync(join(dir, folder), { recursive: true });
  const path = join(dir, folder, 'card.json');
  writeFileSync(path, typeof value === 'string' ? value : JSON.stringify(value));
  const at = new Date(Date.now() - ageDays * 86_400_000);
  utimesSync(path, at, at);
}

const question = {
  title: 'Boss timer',
  repo: 'instance/games',
  ticket: 21,
  kind: 'question',
  question: 'Should the boss wait for the player?',
  options: ['Wait', 'Attack at once'],
};

async function fixture() {
  const dir = mkdtempSync(join(tmpdir(), 'review-cards-'));
  card(dir, 'core-3441-r1', {
    title: 'Edit buttons in yellow',
    repo: 'its-everdred/open-game-maker',
    ticket: 3441,
    media: [
      { file: 'before.png', label: 'Before' },
      { file: 'after.png', label: 'After' },
      { file: 'leak.png', label: 'Leak' },
    ],
  });
  // A worker's question in words, from a ticket still being worked on.
  card(dir, 'og-question', question);
  writeFileSync(join(dir, 'core-3441-r1', 'before.png'), await png(390, 844));
  writeFileSync(join(dir, 'core-3441-r1', 'after.png'), await png(844, 390));
  // A symlink out of the card's folder is data from a worker, never permission to read the host.
  const secret = mkdtempSync(join(tmpdir(), 'review-cards-secret-'));
  writeFileSync(join(secret, 'secret.png'), await png(10, 10));
  symlinkSync(join(secret, 'secret.png'), join(dir, 'core-3441-r1', 'leak.png'));
  card(dir, 'og-closed', { title: 'Merged round', repo: 'instance/games', ticket: 9, media: [] });
  card(dir, 'og-old', { title: 'Two weeks ago', repo: 'instance/games', ticket: 10 }, 30);
  // A card's repo is a worker's word: one naming a repository outside this instance is never shown or answered.
  card(dir, 'foreign', { title: 'Elsewhere', repo: 'someone/else', ticket: 12 });
  card(dir, 'broken', '{not json');
  card(dir, 'escape', { title: 'Escape', repo: 'instance/games', ticket: 11, media: [{ file: '../x.png' }] });
  return dir;
}

function runnerFor(deps: ReturnType<typeof makeDeps>, readFails = false) {
  const events = createWorkEventLog(deps.db);
  const message = vi.fn(async (ref: WorkRef, text: string, key: string) => {
    // Like the real runner, a repeated key writes nothing.
    const applied = !events.find(ref, 'message.posted', key);
    if (applied) events.record(ref, 'message.posted', { key, text });
    return { ref, key, generation: 1, applied, at: new Date().toISOString() };
  });
  const read = vi.fn(async (ref: WorkRef): Promise<WorkFacts> => {
    if (readFails) throw new Error('GitHub is down');
    return {
      state: ref.issue === 9 ? 'closed' : 'in_progress',
      held: false,
      blocked: false,
      reasons: [],
      updatedAt: new Date().toISOString(),
    };
  });
  const history = vi.fn(async () => [
    { id: 'l1', at: '2026-12-18T10:00:00.000Z', kind: 'step' as const, text: 'Read the menu code' },
  ]);
  const runner: WorkRunner = { history, file: vi.fn(), start: vi.fn(), cancel: vi.fn(), message, read };
  deps.registry.workRunner = runner;
  return { message, read };
}

async function setup(readFails = false) {
  const dir = await fixture();
  vi.stubEnv('OGM_REVIEW_CARDS_DIR', dir);
  cardMediaTiming.inboxWaitMs = 120_000;
  const deps = makeDeps();
  deps.config.aiurEnabled = false;
  deps.config.coreRepo = { owner: 'its-everdred', name: 'open-game-maker' };
  deps.config.instanceRepo = { owner: 'instance', name: 'games' };
  deps.config.instanceOwnerId = ids.owner;
  installUsers(deps, [
    { kind: 'user', userId: ids.owner, platformRole: 'none', capability: 'creator', email: 'o@example.test' },
    { kind: 'user', userId: ids.other, platformRole: 'none', capability: 'creator', email: 'c@example.test' },
  ]);
  deps.registry.coreAiurClients = [];
  const { message, read } = runnerFor(deps, readFails);
  const { app } = await makeApp(deps);
  return { app, message, read, dir, deps };
}

afterEach(() => vi.unstubAllEnvs());

type Listed = {
  text_only?: boolean;
  decision_id: string;
  ticket: string;
  options: { id: string; label: string; media?: unknown }[];
};

describe('relay review cards in the app without aiur', () => {
  it('lists each open, recent round for the instance owner with its pictures, and nothing for anyone else', async () => {
    const { app } = await setup();
    expect((await app.request('/api/v1/me/core-commands', { headers: asUser(ids.other) })).status).toBe(403);
    const page = (await (await app.request('/api/v1/me/core-commands', { headers: asUser(ids.owner) })).json()) as {
      commands: Listed[];
      targetsUnavailable: boolean;
    };
    // The closed ticket's round, the old one, the broken file and the path escape are not cards.
    expect(page.commands.map((command) => command.ticket).sort()).toEqual(['21', '3441']);
    const round = page.commands.find((command) => command.ticket === '3441');
    // Its pictures are declared, so one that cannot be read is missing media, never a question in words.
    expect(round!.text_only).toBeUndefined();
    expect(round!.decision_id).toMatch(/^dec_[0-9a-f]{16}$/u);
    expect(round!.options.map(({ id, label }) => [id, label])).toEqual([
      ['m1', 'Before'],
      ['m2', 'After'],
      ['m3', 'Leak'],
    ]);
    expect(round!.options[0]!.media).toMatchObject({ width: 390, height: 844, kind: 'image' });
    expect(round!.options[1]!.media).toMatchObject({ width: 844, height: 390, kind: 'image' });
    expect(round!.options[2]!.media).toBeUndefined();
    expect(page.targetsUnavailable).toBe(false);

    const tasks = (await (await app.request('/api/v1/me/tasks', { headers: asUser(ids.owner) })).json()) as {
      tasks: { identity: Record<string, string> }[];
    };
    expect(tasks.tasks.map(({ identity }) => identity).filter(({ ticket }) => ticket === '3441')).toEqual([
      {
        source: 'core',
        daemon: 'core',
        repo: 'its-everdred/open-game-maker',
        ticket: '3441',
        command_id: round!.decision_id,
      },
    ]);
    expect((await app.request('/api/v1/me/tasks', { headers: asUser(ids.other) })).status).toBe(403);
  });

  it('delivers picks, notes and Done to the ticket once, then the card leaves the inbox', async () => {
    const { app, message } = await setup();
    const list = async () =>
      (
        (await (await app.request('/api/v1/me/core-commands', { headers: asUser(ids.owner) })).json()) as {
          commands: Listed[];
        }
      ).commands;
    const round = (await list()).find((command) => command.ticket === '3441');
    const answer = (as: string, body: unknown) =>
      app.request(`/api/v1/core/commands/${round!.decision_id}/answer`, {
        method: 'POST',
        headers: { ...asUser(as), 'content-type': 'application/json' },
        body: JSON.stringify(body),
      });
    const body = {
      option_id: 'm2',
      version: 1,
      review: { likes: ['m2'], dislikes: [{ option_id: 'm1', reason: 'Needs changes: make the edit buttons yellow' }] },
    };
    expect((await answer(ids.other, body)).status).toBe(403);
    expect((await answer(ids.owner, { ...body, option_id: 'zz' })).status).toBe(400);
    expect(message).not.toHaveBeenCalled();

    expect((await answer(ids.owner, body)).status).toBe(200);
    expect(message).toHaveBeenCalledTimes(1);
    const [ref, text, key] = message.mock.calls[0]!;
    expect(ref).toEqual({ repo: 'its-everdred/open-game-maker', issue: 3441 });
    expect(key).toBe(`review-${round!.decision_id}`);
    expect(text).toContain('- Liked: After');
    expect(text).toContain('- Needs changes: Before: "make the edit buttons yellow"');
    // Done with a partial pick is still final: the unjudged picture is named, not waited for.
    expect(text).toContain('- Not judged: Leak');
    expect(text).toContain('Done');

    expect((await list()).map((command) => command.ticket)).toEqual(['21']);
    // A repeated send (a double tap, a lost reply) gets the same answer and posts nothing.
    const again = await answer(ids.owner, body);
    expect([again.status, await again.json()]).toEqual([200, { delivered: true }]);
    expect(message).toHaveBeenCalledTimes(1);
  });
});

describe("a card ticket's conversation without aiur", () => {
  // After Send the Reviews screen opens the ticket's conversation: it must load, not fail on aiur being off.
  it("shows a card ticket's delivered words and sends the creator's messages through the runner", async () => {
    const { app, message } = await setup();
    const conversation = (as: string, ticket = '3441', init: RequestInit = {}) =>
      app.request(`/api/v1/core/tickets/${ticket}/conversation`, {
        ...init,
        headers: { ...asUser(as), 'content-type': 'application/json' },
      });
    expect((await conversation(ids.other)).status).toBe(403);
    // The worker's own history is there before anyone writes (#3518).
    const step = { id: 'log:l1', at: '2026-12-18T10:00:00.000Z', kind: 'step', text: 'Read the menu code' };
    expect(await (await conversation(ids.owner)).json()).toEqual({ messages: [step], workerUnavailable: false });

    const post = (id: string) =>
      conversation(ids.owner, '3441', { method: 'POST', body: JSON.stringify({ id, text: 'Feet slide' }) });
    expect([(await post('m-1')).status, (await post('m-1')).status]).toEqual([200, 200]);
    expect(message).toHaveBeenCalledWith(
      { repo: 'its-everdred/open-game-maker', issue: 3441 },
      'Feet slide',
      'chat-m-1',
    );
    expect(await (await conversation(ids.owner)).json()).toEqual({
      messages: [step, { id: 'sent:chat-m-1', at: expect.any(String), text: 'Feet slide', actor: 'creator' }],
      workerUnavailable: false,
    });
    // A ticket with no card is not this context's to answer: it keeps aiur's refusal.
    expect((await conversation(ids.owner, '77')).status).toBe(409);
  });
});

describe("a card ticket's conversation when it cannot be sure or cannot send", () => {
  const send = (app: Awaited<ReturnType<typeof setup>>['app'], ticket: string, id: string, text: string) =>
    app.request(`/api/v1/core/tickets/${ticket}/conversation`, {
      method: 'POST',
      headers: { ...asUser(ids.owner), 'content-type': 'application/json' },
      body: JSON.stringify({ id, text }),
    });
  const read = (app: Awaited<ReturnType<typeof setup>>['app'], ticket: string) =>
    app.request(`/api/v1/core/tickets/${ticket}/conversation`, { headers: asUser(ids.owner) });

  it('never reaches a repo this instance does not own, nor guesses between two of its own', async () => {
    const { app, message, dir } = await setup();
    // Ticket 12's only card names someone else's repo.
    expect([(await read(app, '12')).status, (await send(app, '12', 'm-1', 'hi')).status]).toEqual([409, 409]);
    // The browser sends only the number: with cards on 3441 in two known repos, the words could land on either issue.
    card(dir, 'og-same-number', { title: 'Same number', repo: 'instance/games', ticket: 3441 });
    expect([(await read(app, '3441')).status, (await send(app, '3441', 'm-2', 'hi')).status]).toEqual([409, 409]);
    expect(message).not.toHaveBeenCalled();
  });

  it('refuses other words under a used message id, and keeps nothing when delivery fails', async () => {
    const { app, message } = await setup();
    message.mockRejectedValueOnce(new Error('GitHub is down'));
    expect((await send(app, '3441', 'm-1', 'Feet slide')).status).toBe(503);
    expect(await (await read(app, '3441')).text()).not.toContain('Feet slide');
    expect((await send(app, '3441', 'm-1', 'Feet slide')).status).toBe(200);
    // The runner keeps the first text for a key: a different message under the same id would vanish as "sent".
    const reused = await send(app, '3441', 'm-1', 'Something else');
    expect([reused.status, ((await reused.json()) as { error: string }).error]).toEqual([409, 'message_id_conflict']);
    expect(message).toHaveBeenCalledTimes(2);
  });
});

describe('relay review cards when something fails', () => {
  const list = async (app: Awaited<ReturnType<typeof setup>>['app']) =>
    (await (await app.request('/api/v1/me/core-commands', { headers: asUser(ids.owner) })).json()) as {
      commands: Listed[];
      targetsUnavailable: boolean;
    };

  it('keeps the card open when delivery fails, so the creator can send again', async () => {
    const { app, message } = await setup();
    message.mockRejectedValueOnce(new Error('GitHub is down'));
    const round = (await list(app)).commands.find((command) => command.ticket === '3441');
    const answer = () =>
      app.request(`/api/v1/core/commands/${round!.decision_id}/answer`, {
        method: 'POST',
        headers: { ...asUser(ids.owner), 'content-type': 'application/json' },
        body: JSON.stringify({ option_id: 'm1', version: 1, review: { likes: ['m1'], dislikes: [] } }),
      });
    expect((await answer()).status).toBe(503);
    expect((await list(app)).commands.map((command) => command.decision_id)).toContain(round!.decision_id);
    expect((await answer()).status).toBe(200);
    expect((await list(app)).commands.map((command) => command.ticket)).toEqual(['21']);
  });

  it('reports an incomplete list, not an empty inbox, when tickets cannot be read', async () => {
    const { app } = await setup(true);
    const page = await list(app);
    expect([page.commands, page.targetsUnavailable]).toEqual([[], true]);
  });
});

type App = Awaited<ReturnType<typeof setup>>['app'];
const send = (app: App, path: string, body?: unknown, method = 'POST', as = ids.owner) =>
  app.request(`/api/v1/core/${path}`, {
    method,
    headers: { ...asUser(as), 'content-type': 'application/json' },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
async function cardFor(app: App, ticket: string) {
  const page = await app.request('/api/v1/me/core-commands', { headers: asUser(ids.owner) });
  return ((await page.json()) as { commands: Listed[] }).commands.find((command) => command.ticket === ticket);
}

describe("a worker's question", () => {
  it('can be answered in words, and the pick reaches the worker who asked', async () => {
    const { app, message } = await setup();
    const asked = await cardFor(app, '21');
    // Without this mark the app takes an option without a picture for missing media and offers no answer.
    expect(asked).toMatchObject({ text_only: true, options: [{ label: 'Wait' }, { label: 'Attack at once' }] });
    const body = { option_id: 'o1', version: 1, review: { likes: ['o1'], dislikes: [] } };
    expect((await send(app, `commands/${asked!.decision_id}/answer`, body)).status).toBe(200);
    expect(message.mock.calls[0]![0]).toEqual({ repo: 'instance/games', issue: 21 });
    expect(message.mock.calls[0]![1]).toContain('- Answer: Wait');
  });

  it('that the creator dismisses leaves the list and tells the worker to decide, after the time to undo', async () => {
    const { app, message, read, deps } = await setup();
    const asked = await cardFor(app, '21');
    const path = `commands/${asked!.decision_id}`;
    const deliver = (now = Date.now() + 60_000) =>
      deliverCardDismissals({ db: deps.db, runner: deps.registry.workRunner!, log: () => {}, now: () => now });
    const dismiss = async () =>
      (await (await send(app, `${path}/dismiss`, { version: 1 })).json()) as { id: string; remainingMs: number };

    expect((await send(app, `${path}/dismiss`, { version: 1 }, 'POST', ids.other)).status).toBe(403);
    const first = await dismiss();
    expect(first.remainingMs).toBeGreaterThan(0);
    expect(await cardFor(app, '21')).toBeUndefined();
    await deliver(Date.now());
    expect((await send(app, `inbox-dismissals/${first.id}`, undefined, 'DELETE')).status).toBe(200);
    expect(await cardFor(app, '21')).toBeDefined();
    await deliver();
    expect(message).not.toHaveBeenCalled();

    await dismiss();
    expect((await send(app, `${path}/answer`, { option_id: 'o1', version: 1 })).status).toBe(409);
    await deliver();
    await deliver();
    expect(message).toHaveBeenCalledTimes(1);
    expect(message.mock.calls[0]![1]).toContain('go on with your own recommendation');

    // Its ticket closed meanwhile: there is no worker left to tell.
    const round = await cardFor(app, '3441');
    expect((await send(app, `commands/${round!.decision_id}/dismiss`, { version: 1 })).status).toBe(200);
    read.mockResolvedValue({ state: 'closed', held: false, blocked: false, reasons: [], updatedAt: '' });
    await deliver();
    expect(message).toHaveBeenCalledTimes(1);
  });
});

it('tells the worker once when a picture of its round cannot be read', async () => {
  const { app, message } = await setup();
  const path = async (ticket: string) => `commands/${(await cardFor(app, ticket))!.decision_id}/missing-media`;
  expect((await send(app, await path('21'))).status).toBe(409);
  expect((await send(app, await path('3441'))).status).toBe(200);
  expect(message.mock.calls.map(([ref, , key]) => [ref.issue, key])).toEqual([
    [3441, expect.stringMatching(/^review-media-dec_/u)],
  ]);
  // The round stays open: a message about a picture is not the creator's answer.
  expect(await cardFor(app, '3441')).toBeDefined();
});

describe('card shapes', () => {
  const base: CardFile = { title: 'T', repo: 'o/r', ticket: 1 };

  it('a single-picture round shows it once, beside the words for the other verdict', () => {
    expect(cardOptions({ ...base, media: [{ file: 'a.png' }] })).toEqual([
      { id: 'approve', label: 'Approve', file: 'a.png' },
      { id: 'needs_changes', label: 'Needs changes' },
    ]);
  });

  it('counts as asked in words only while every picture it names can be shown', () => {
    const file = { ...base, media: [{ file: 'a.png' }] };
    const card = { id: 'dec_0123456789abcdef', folder: 'f', openedAt: '2026-12-19T00:00:00.000Z', file };
    const shown = { url: 'https://app.example.test/a.png', width: 1, height: 1, kind: 'image' as const };
    const origin = 'https://app.example.test';
    expect(cardCommand(card, new Map([['a.png', shown]]), origin)).toMatchObject({ text_only: true });
    expect(cardCommand(card, new Map(), origin)?.text_only).toBeUndefined();
  });

  it("a worker's question offers its own options, with pictures where it gave them", () => {
    const question = {
      ...base,
      kind: 'question',
      question: 'Which sword?',
      options: ['Short', { label: 'Long', file: 'l.png' }],
    };
    expect(cardOptions(question)).toEqual([
      { id: 'o1', label: 'Short' },
      { id: 'o2', label: 'Long', file: 'l.png' },
    ]);
    const card = { id: 'card-1', folder: 'f', openedAt: '2026-12-19T00:00:00.000Z', file: question };
    expect(answerText(card, 'o2')).toContain('Answer: Long');
    // The shared card sends a pick as its one like, and no pick at all when the creator only wrote a note.
    const picked = { likes: ['o2'], dislikes: [], liked_notes: [{ option_id: 'o2', reason: 'but thinner' }] };
    expect(answerText(card, 'o2', picked)).toContain('- Answer: Long: "but thinner"\nDone');
    expect(answerText(card, 'o1', { likes: [], dislikes: [], notes: 'Neither' })).toContain(
      '- Notes: "Neither"\n- No option was picked.\nDone',
    );
  });

  it('tells a thumbs down from a request for changes', () => {
    const file = { ...base, media: [{ file: 'a.png' }, { file: 'b.png' }] };
    const card = { id: 'card-1', folder: 'f', openedAt: '2026-12-19T00:00:00.000Z', file };
    const dislikes = [
      { option_id: 'm1', reason: 'too dark' },
      { option_id: 'm2', reason: 'Needs changes' },
    ];
    expect(answerText(card, 'm1', { likes: [], dislikes })).toContain(
      '- Disliked: a.png: "too dark"\n- Needs changes: b.png\n',
    );
  });
});
