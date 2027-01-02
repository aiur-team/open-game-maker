import { describe, expect, it } from 'vitest';

import { newChatWork } from '../src/qa-chat-audit.js';
import { chatSendPath, chatWriteGuard } from '../src/qa-chat-e2e.js';
import {
  matchesChatScope,
  type ChatTarget,
  type OpenTaskTarget,
  type TerminalChatTarget,
} from '../src/qa-chat-surfaces.js';
import { editorReplyWasSpoken, isEditorVoicePhrase } from '../src/qa-editor-voice.js';

const origin = 'https://preview.example.test';
const sha = 'a'.repeat(40);
const prompt = 'Can you answer this question?';
const terminal: TerminalChatTarget = {
  surface: 'ticket',
  gameId: 'qa-game',
  terminalJob: { id: 'j_closed', branchId: 'branch-old', title: 'Finished task' },
};
const open: OpenTaskTarget = { surface: 'ticket', gameId: 'qa-game', openJob: { id: 'j_open', title: 'Open task' } };

describe('preview chat write guard', () => {
  const surfaces = [
    [{ surface: 'editor', gameId: 'qa-game' }, '?branch=main', { message: prompt }],
    [{ surface: 'game', gameId: 'qa-game' }, '?branch=main', { message: prompt }],
    [{ surface: 'executor' }, '', { text: prompt }],
    [{ surface: 'ticket', gameId: 'qa-game', ticket: '12' }, '', { text: prompt }],
    [terminal, '?branch=branch-old&job=j_closed', { message: prompt }],
    [open, '', { text: prompt }],
  ] satisfies [ChatTarget, string, Record<string, string>][];

  it.each(surfaces)('allows only one intended turn on %o', (target, query, body) => {
    const guard = chatWriteGuard(origin, target, prompt, sha);
    const url = new URL(chatSendPath(target) + query, origin);
    expect(guard.allow('POST', url, body, sha)).toBe(false);
    guard.arm();
    expect(guard.allow('POST', url, body, 'b'.repeat(40))).toBe(false);
    expect(guard.allow('POST', url, { text: 'other' }, sha)).toBe(false);
    expect(guard.allow('POST', new URL(url.pathname + url.search, 'https://other.example.test'), body, sha)).toBe(
      false,
    );
    expect(guard.allow('POST', new URL('/api/v1/jobs', origin), body, sha)).toBe(false);
    expect(guard.allow('POST', url, body, sha)).toBe(true);
    expect(guard.allow('POST', url, body, sha)).toBe(false);
  });

  it('matches only the selected terminal job and branch for both sends and history', () => {
    const guard = chatWriteGuard(origin, terminal, prompt, sha);
    guard.arm();
    const address = (query: string) => new URL(chatSendPath(terminal) + query, origin);
    for (const query of [
      '?branch=branch-old',
      '?branch=main&job=j_closed',
      '?branch=branch-old&job=j_other',
      '?branch=branch-old&job=j_closed&job=j_other',
    ]) {
      expect(matchesChatScope(address(query), terminal)).toBe(false);
      expect(guard.allow('POST', address(query), { message: prompt }, sha)).toBe(false);
    }
    const exact = address('?branch=branch-old&job=j_closed');
    expect(guard.allow('POST', exact, { text: prompt }, sha)).toBe(false);
    expect(guard.allow('POST', new URL('/api/v1/jobs/j_closed/chat', origin), { text: prompt }, sha)).toBe(false);
    expect(guard.allow('POST', exact, { message: prompt }, sha)).toBe(true);
    expect(matchesChatScope(address('?job=j_closed&branch=branch-old&after=8'), terminal)).toBe(true);
    expect(matchesChatScope(address('?branch=main&job=j_closed'), { surface: 'editor', gameId: 'qa-game' })).toBe(
      false,
    );
  });

  it('allows automatic token probes for the selected ticket or legacy Executor without admitting a voice call', () => {
    const url = new URL('/api/v1/voice/token', origin);
    const ticket = { kind: 'ticket', game_id: 'qa-game', ticket: '12', creator_id: 'qa-owner' };
    const guard = chatWriteGuard(origin, { surface: 'ticket', gameId: 'qa-game', ticket: '12' }, prompt, sha);
    expect(guard.allow('POST', url, { target: ticket }, sha)).toBe(true);
    expect(guard.allow('POST', url, { target: { ...ticket, ticket: '13' } }, sha)).toBe(false);
    expect(guard.allow('POST', url, { target: { ...ticket, game_id: 'other-game' } }, sha)).toBe(false);
    const executor = { kind: 'executor', game_id: 'core', creator_id: 'qa-owner' };
    const legacy = chatWriteGuard(origin, { surface: 'executor' }, prompt, sha);
    expect(legacy.allow('POST', url, { target: executor }, sha)).toBe(true);
    expect(
      legacy.allow('POST', url, { target: { ...executor, session_id: '7f6a45b8-d91d-4d54-9a78-11675a33a8dd' } }, sha),
    ).toBe(false);
    expect(legacy.allow('POST', url, { target: ticket }, sha)).toBe(false);
  });

  it.each(['editor', 'game'] as const)(
    'permits %s setup but refuses an edit-branch mismatch or work confirmation',
    (surface) => {
      const target = { surface, gameId: 'qa-game' } as const;
      const guard = chatWriteGuard(origin, target, prompt, sha);
      guard.arm();
      expect(guard.allow('POST', new URL('/api/v1/games/qa-game/branches/main/lease', origin), {}, null)).toBe(true);
      expect(guard.allow('POST', new URL('/api/v1/games/qa-game/play', origin), {}, null)).toBe(true);
      expect(guard.allow('POST', new URL('/api/v1/games/another-game/play', origin), {}, null)).toBe(false);
      expect(guard.allow('POST', new URL('/api/v1/games/qa-game/saves/lease/heartbeat', origin), {}, null)).toBe(true);
      expect(guard.allow('POST', new URL('/api/v1/games/another-game/saves/lease/heartbeat', origin), {}, null)).toBe(
        false,
      );
      expect(guard.allow('POST', new URL('/api/v1/games/qa-game/play-events', origin), {}, null)).toBe(true);
      expect(guard.allow('PUT', new URL('/api/v1/games/qa-game/saves/auto', origin), {}, null)).toBe(
        surface === 'game',
      );
      expect(guard.allow('PUT', new URL('/api/v1/games/other-game/saves/auto', origin), {}, null)).toBe(false);
      expect(guard.allow('PUT', new URL('/api/v1/games/qa-game/saves/1', origin), {}, null)).toBe(false);
      expect(guard.allow('POST', new URL('/api/v1/artifacts/frame-bindings', origin), { game: 'qa-game' }, null)).toBe(
        true,
      );
      expect(guard.allow('POST', new URL('/api/v1/analytics/events', origin), { events: [] }, null)).toBe(true);
      const path = chatSendPath(target);
      expect(guard.allow('POST', new URL(path + '?branch=other', origin), { message: prompt }, sha)).toBe(false);
      expect(guard.allow('POST', new URL(path + '/turn/confirm?branch=main', origin), {}, sha)).toBe(false);
    },
  );
});

it('keeps New Game Talk to one draft and one message in it', () => {
  const guard = chatWriteGuard(origin, { surface: 'new-game' }, prompt, sha);
  const drafts = new URL('/api/v1/game-drafts', origin);
  const chat = (draft: string) => new URL(`/api/v1/jobs/draft%3A${draft}/chat`, origin);
  guard.arm();
  // The app retries a refused draft, so only an opened one ends the allowance.
  expect(guard.allow('POST', drafts, { choices: {} }, sha)).toBe(true);
  expect(guard.allow('POST', drafts, { choices: {} }, sha)).toBe(true);
  expect(guard.allow('POST', chat('d_1'), { text: prompt }, sha)).toBe(false);
  guard.talkIn('d_1');
  expect(guard.allow('POST', drafts, { choices: {} }, sha)).toBe(false);
  expect(guard.allow('POST', chat('d_2'), { text: prompt }, sha)).toBe(false);
  expect(guard.allow('POST', new URL('/api/v1/games', origin), {}, sha)).toBe(false);
  expect(guard.allow('POST', chat('d_1'), { text: prompt }, sha)).toBe(true);
  expect(guard.allow('POST', chat('d_1'), { text: prompt }, sha)).toBe(false);
  const target = { kind: 'scope', game_id: 'draft', session_id: 'd_1', creator_id: 'qa-owner' };
  expect(guard.allow('POST', new URL('/api/v1/voice/token', origin), { target }, sha)).toBe(true);
});

it('lets New Game keep its unfinished game for other devices, and nothing else there', () => {
  const unfinished = new URL('/api/v1/new-game/unfinished', origin);
  const guard = chatWriteGuard(origin, { surface: 'new-game' }, prompt, sha);
  expect(guard.allow('PUT', unfinished, { picks: {} }, sha)).toBe(true);
  for (const method of ['POST', 'PATCH', 'DELETE']) expect(guard.allow(method, unfinished, {}, sha)).toBe(false);
  for (const path of ['/api/v1/new-game/unfinished/x', '/api/v1/new-game', '/api/v1/games'])
    expect(guard.allow('PUT', new URL(path, origin), {}, sha)).toBe(false);
  const editor = chatWriteGuard(origin, { surface: 'editor', gameId: 'qa-game' }, prompt, sha);
  expect(editor.allow('PUT', unfinished, { picks: {} }, sha)).toBe(false);
});

describe('preview private conversation voice guard', () => {
  const session_id = '7f6a45b8-d91d-4d54-9a78-11675a33a8dd';
  const privateChats = [
    { target: { surface: 'editor', gameId: 'qa-game' }, branch: 'main', query: '?branch=main' },
    { target: { surface: 'game', gameId: 'qa-game' }, branch: 'main', query: '?branch=main' },
    { target: terminal, branch: 'branch-old', query: '?branch=branch-old&job=j_closed' },
  ] satisfies { target: ChatTarget; branch: string; query: string }[];

  // The chat of a task without a ticket probes as an edit bound to its job, one with a ticket as its build.
  it.each([
    { kind: 'edit', session_id },
    { kind: 'build', ticket: '12' },
  ])('allows the token probe of only the selected unfinished task: %o', (probe) => {
    const url = new URL('/api/v1/voice/token', origin);
    const guard = chatWriteGuard(origin, open, prompt, sha);
    const target = { ...probe, game_id: 'qa-game', creator_id: 'qa-owner', job_id: 'j_open' };
    expect(guard.allow('POST', url, { target }, sha)).toBe(true);
    expect(guard.allow('POST', url, { target: { ...target, job_id: 'j_other' } }, sha)).toBe(false);
  });

  it.each(privateChats)('allows a voice probe only for the game and branch of $target', ({ target: chat, branch }) => {
    const guard = chatWriteGuard(origin, chat, prompt, sha);
    const url = new URL('/api/v1/voice/token', origin);
    const target = {
      kind: 'game_conversation',
      game_id: 'qa-game',
      branch_id: branch,
      creator_id: 'qa-owner',
      session_id,
    };
    expect(guard.allow('POST', url, { target }, sha)).toBe(true);
    expect(guard.allow('POST', url, { target: { ...target, game_id: 'other-game' } }, sha)).toBe(false);
    expect(guard.allow('POST', url, { target: { ...target, branch_id: 'other' } }, sha)).toBe(false);
    expect(guard.allow('POST', url, { target: { ...target, kind: 'edit' } }, sha)).toBe(false);
  });

  it.each(privateChats)('allows only the fixture question in the voice audit of $target', ({ target, query }) => {
    const guard = chatWriteGuard(origin, target, prompt, sha, true);
    const url = new URL(chatSendPath(target) + query, origin);
    guard.arm();
    expect(guard.allow('POST', url, { message: 'Make the sky blue.' }, sha)).toBe(false);
    expect(guard.allow('POST', url, { message: 'Hello? Can you hear me?' }, 'b'.repeat(40))).toBe(false);
    expect(guard.allow('POST', url, { message: 'Hello? Can you hear me?' }, sha)).toBe(true);
    expect(guard.allow('POST', url, { message: 'Hello? Can you hear me?' }, sha)).toBe(false);
  });

  it.each(privateChats)('permits only the selected dictation target before a call in $target', ({ target: chat }) => {
    const guard = chatWriteGuard(origin, chat, prompt, sha, true);
    const url = new URL('/api/v1/voice/dictation-token', origin);
    const target = { kind: 'edit', game_id: 'qa-game', creator_id: 'qa-owner', session_id };
    expect(guard.allow('POST', url, { target }, sha)).toBe(true);
    expect(guard.allow('POST', url, { target: { ...target, game_id: 'other-game' } }, sha)).toBe(false);
    expect(guard.allow('POST', url, { target: { ...target, job_id: 'job' } }, sha)).toBe(false);
  });

  it.each<ChatTarget>([
    { surface: 'executor' },
    { surface: 'new-game' },
    { surface: 'ticket', gameId: 'qa-game', ticket: '12' },
    open,
  ])('refuses dictation in %o, which has no voice audit', (chat) => {
    const guard = chatWriteGuard(origin, chat, prompt, sha, true);
    const target = { kind: 'edit', game_id: 'qa-game', creator_id: 'qa-owner', session_id };
    expect(guard.allow('POST', new URL('/api/v1/voice/dictation-token', origin), { target }, sha)).toBe(false);
  });
});

it('requires the entire spoken question and the entire actual private reply in the speech probe', () => {
  expect(isEditorVoicePhrase('Hello? Can you hear me?')).toBe(true);
  expect(isEditorVoicePhrase('Can you hear me?')).toBe(false);
  expect(isEditorVoicePhrase('Hello? Can you hear me? Add a door.')).toBe(false);
  const reply = 'Yes, I can hear you. What is your question?';
  expect(editorReplyWasSpoken(reply, ['Yes, I can hear you.'])).toBe(false);
  expect(editorReplyWasSpoken(reply, ['Yes, I can hear you.', 'What is your question?'])).toBe(true);
});

it('detects new jobs and issues even if another disappears or issue numbers overlap across trackers', () => {
  expect(
    newChatWork(
      { jobs: ['job-old', 'job-kept'], tickets: ['test/core#1', 'test/game#2'] },
      { jobs: ['job-kept', 'job-new'], tickets: ['test/core#1', 'test/core#2'] },
    ),
  ).toEqual({ jobs: 1, tickets: 1 });
});
