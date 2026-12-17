import { describe, expect, it } from 'vitest';

import { newChatWork } from '../src/qa-chat-audit.js';
import { chatSendPath, chatWriteGuard } from '../src/qa-chat-e2e.js';
import type { ChatTarget } from '../src/qa-chat-surfaces.js';

const origin = 'https://preview.example.test';
const sha = 'a'.repeat(40);
const prompt = 'Can you answer this question?';

describe('preview chat write guard', () => {
  const surfaces = [
    [{ surface: 'editor', gameId: 'qa-game' }, '?branch=main', { message: prompt }],
    [{ surface: 'executor' }, '', { text: prompt }],
    [{ surface: 'ticket', gameId: 'qa-game', ticket: '12' }, '', { text: prompt }],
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

  it('permits editor setup but refuses an edit-branch mismatch or work confirmation', () => {
    const target = { surface: 'editor', gameId: 'qa-game' } as const;
    const guard = chatWriteGuard(origin, target, prompt, sha);
    guard.arm();
    expect(guard.allow('POST', new URL('/api/v1/games/qa-game/branches/main/lease', origin), {}, null)).toBe(true);
    expect(guard.allow('POST', new URL('/api/v1/artifacts/frame-bindings', origin), { game: 'qa-game' }, null)).toBe(
      true,
    );
    expect(guard.allow('POST', new URL('/api/v1/analytics/events', origin), { events: [] }, null)).toBe(true);
    const path = chatSendPath(target);
    expect(guard.allow('POST', new URL(path + '?branch=other', origin), { message: prompt }, sha)).toBe(false);
    expect(guard.allow('POST', new URL(path + '/turn/confirm?branch=main', origin), {}, sha)).toBe(false);
  });
});

it('detects new jobs and issues even if another disappears or issue numbers overlap across trackers', () => {
  expect(
    newChatWork(
      { jobs: ['job-old', 'job-kept'], tickets: ['test/core#1', 'test/game#2'] },
      { jobs: ['job-kept', 'job-new'], tickets: ['test/core#1', 'test/core#2'] },
    ),
  ).toEqual({ jobs: 1, tickets: 1 });
});
