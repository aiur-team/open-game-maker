import { expect, it, vi } from 'vitest';
import { AiurHttpError } from '@ogm/aiur-client';
import { aiurReworkDelivery } from '../../src/review-rounds/aiur-delivery.js';

it('finds a queued marker on an older page before retrying rework', async () => {
  const ticketTranscript = vi
    .fn()
    .mockResolvedValueOnce({ events: [], nextCursor: '12' })
    .mockResolvedValueOnce({
      events: [{ body: 'reason <!-- gm-review-verdict:r -->', turn_id: null }],
      nextCursor: null,
    });
  const rework = vi.fn();
  const issue = vi.fn().mockResolvedValue({ status: 'idle', running: null, queue: { depth: 1 } });
  const delivery = aiurReworkDelivery({ ticketTranscript, rework, issue }, 'r', '2026-01-01T00:00:00Z');
  expect(await delivery.findMarker('42', '<!-- gm-review-verdict:r -->')).toEqual({ runId: null, pending: true });
  expect(ticketTranscript).toHaveBeenLastCalledWith('42', '12');
  expect(rework).not.toHaveBeenCalled();
});

it('fails closed on a repeated cursor rather than treating an incomplete search as absence', async () => {
  const delivery = aiurReworkDelivery(
    { ticketTranscript: vi.fn().mockResolvedValue({ events: [], nextCursor: '12' }), rework: vi.fn(), issue: vi.fn() },
    'r',
    '2026-01-01T00:00:00Z',
  );
  await expect(delivery.findMarker('42', 'marker')).rejects.toThrow('aiur_transcript_cursor_repeated');
});

it('records the consuming turn even if the worker finished before the next pass', async () => {
  const issue = vi.fn();
  const delivery = aiurReworkDelivery(
    {
      ticketTranscript: vi
        .fn()
        .mockResolvedValue({ events: [{ body: 'marker', turn_id: 'run-finished' }], nextCursor: null }),
      rework: vi.fn(),
      issue,
    },
    'r',
    '2026-01-01T00:00:00Z',
  );
  expect(await delivery.findMarker('42', 'marker')).toEqual({ runId: 'run-finished' });
  expect(issue).not.toHaveBeenCalled();
});

it('waits for the queued input to drain into a new worker session before naming its run', async () => {
  const client = {
    ticketTranscript: vi.fn().mockResolvedValue({ events: [{ body: 'marker' }], nextCursor: null }),
    rework: vi.fn(),
    issue: vi.fn().mockResolvedValue({
      status: 'running',
      running: { session_id: 'session-1', started_at: '2026-01-01T00:00:01Z' },
      queue: { depth: 1 },
    }),
  };
  const delivery = aiurReworkDelivery(client, 'r', '2026-01-01T00:00:00Z');
  expect(await delivery.findMarker('42', 'marker')).toEqual({ runId: null, pending: true });
  client.issue.mockResolvedValue({
    status: 'running',
    running: { session_id: 'session-1', started_at: '2026-01-01T00:00:01Z' },
    queue: { depth: 0 },
  });
  expect(await delivery.findMarker('42', 'marker')).toEqual({ runId: 'session-1' });
});

it('settles a queued marker when the ticket has no queued input or active worker', async () => {
  const delivery = aiurReworkDelivery(
    {
      ticketTranscript: vi.fn().mockResolvedValue({ events: [{ body: 'marker' }], nextCursor: null }),
      rework: vi.fn(),
      issue: vi.fn().mockResolvedValue({ status: 'idle', running: null, queue: { depth: 0 } }),
    },
    'r',
    '2026-01-01T00:00:00Z',
  );
  expect(await delivery.findMarker('42', 'marker')).toEqual({ runId: null, pending: false });
});

it('starts an idempotent follow-up with the review context when the original ticket closed', async () => {
  const startAgentConversation = vi.fn().mockResolvedValue({ ticket: '43' });
  const detail = {
    identifier: '42',
    title: 'Improve the jump',
    url: 'https://github.com/owner/game/issues/42',
    state: 'closed',
    status: 'in_progress',
    summary: { text: `The jump animation was merged. ${'x'.repeat(30_000)}` },
    pr: { number: 8, url: 'https://github.com/owner/game/pull/8', state: 'open' },
    media: [],
    timeline: [],
  };
  const client = {
    ticketTranscript: vi.fn().mockResolvedValue({ events: [], nextCursor: null }),
    rework: vi.fn(),
    ticketDetail: vi.fn().mockResolvedValue(detail),
    startAgentConversation,
    message: vi.fn(),
  };
  const delivery = aiurReworkDelivery(client, 'round-a', '2026-12-02T00:00:00Z');
  await delivery.rework('42', 'A: tighter jump\nmake the jump quicker', {
    id: 'round-a',
    gameId: 'game',
    track: 'art',
    phase: 'concept',
    category: 'art',
    round: 3,
    ticket: '42',
    sha: 'a'.repeat(40),
    media: '[{"kind":"image","ref":"review.png"}]',
    postedAt: '2026-12-02T00:00:00Z',
    verdict: 'needs_work',
    notes: 'A: tighter jump\nmake the jump quicker',
    verdictAt: '2026-12-02T00:00:00Z',
    verdictSource: 'preview',
    reReview: null,
  });
  expect(client.rework).not.toHaveBeenCalled();
  expect(startAgentConversation).toHaveBeenCalledOnce();
  expect(startAgentConversation.mock.calls[0]![0]).toMatchObject({
    owner: 'review-follow-up',
    text: expect.stringContaining("Kevin's notes (verbatim):"),
  });
  expect(startAgentConversation.mock.calls[0]![0].client_request_id).toMatch(/^review-round:[a-f0-9]{64}$/u);
  expect(startAgentConversation.mock.calls[0]![0].text).toContain('A: tighter jump\nmake the jump quicker');
  expect(startAgentConversation.mock.calls[0]![0].text).toContain("Kevin's pick: needs_work");
  expect(startAgentConversation.mock.calls[0]![0].text).toContain('https://github.com/owner/game/pull/8');
  expect(startAgentConversation.mock.calls[0]![0].text).toContain('Round: 3; track art; phase concept');
  expect(startAgentConversation.mock.calls[0]![0].text).toContain('[{"kind":"image","ref":"review.png"}]');
  expect(Buffer.byteLength(startAgentConversation.mock.calls[0]![0].text)).toBeLessThanOrEqual(18_000);
  expect(startAgentConversation.mock.calls[0]![0].text).toContain(
    'Original ticket: https://github.com/owner/game/issues/42',
  );
});

it('asks the follow-up agent to check completion before doing work', async () => {
  const startAgentConversation = vi.fn().mockResolvedValue({ ticket: '43' });
  const client = {
    ticketTranscript: vi.fn().mockResolvedValue({ events: [], nextCursor: null }),
    rework: vi.fn(),
    ticketDetail: vi.fn().mockResolvedValue({
      identifier: '42',
      title: 'Improve the jump',
      url: 'https://github.com/owner/game/issues/42',
      state: 'closed',
      status: 'done',
      summary: { text: 'Shipped' },
      pr: {
        number: 8,
        url: 'https://github.com/owner/game/pull/8',
        state: 'merged',
        merged_at: '2026-12-01T00:00:00Z',
      },
      media: [],
      timeline: [],
    }),
    startAgentConversation,
  };
  const delivery = aiurReworkDelivery(client, 'round-b', '2026-12-02T00:00:00Z');
  await delivery.rework('42', 'make it quicker', {
    id: 'round-b',
    gameId: 'game',
    track: 'art',
    phase: 'concept',
    category: 'art',
    round: 1,
    ticket: '42',
    sha: 'a'.repeat(40),
    media: '[]',
    postedAt: '2026-12-02T00:00:00Z',
    verdict: 'needs_work',
    notes: 'make it quicker',
    verdictAt: '2026-12-02T00:00:00Z',
    verdictSource: 'preview',
    reReview: null,
  });
  expect(startAgentConversation).toHaveBeenCalledOnce();
  expect(startAgentConversation.mock.calls[0]![0].text).toContain(
    'First step: decide whether this verdict requests new work',
  );
  expect(startAgentConversation.mock.calls[0]![0].text).toContain('https://github.com/owner/game/pull/8');
  expect(startAgentConversation.mock.calls[0]![0].text).toContain('reply to the player in plain words');
  expect(startAgentConversation.mock.calls[0]![0].text).toContain('stop without a PR');
});

it('recognizes a closed ticket when its transcript has no previous rework marker', async () => {
  const issue = vi.fn();
  const delivery = aiurReworkDelivery(
    {
      ticketTranscript: vi.fn().mockResolvedValue({ events: [], nextCursor: null }),
      issue,
      rework: vi.fn(),
      ticketDetail: vi.fn().mockResolvedValue({ identifier: '42', title: 'Done', state: 'closed', status: 'idle' }),
      startAgentConversation: vi.fn(),
    },
    'closed-round',
    '2026-12-02T00:00:00Z',
  );

  await expect(delivery.findMarker('42', '<!-- gm-review-verdict:closed-round -->')).resolves.toMatchObject({
    runId: null,
    terminal: true,
  });
  expect(issue).not.toHaveBeenCalled();
});

it('keeps maximum multibyte creator notes and media references within the handoff limit', async () => {
  const notes = '界'.repeat(3_900);
  const startAgentConversation = vi.fn().mockResolvedValue({ conversation_id: 'conversation-large' });
  const media = JSON.stringify(
    Array.from({ length: 16 }, (_, index) => ({ kind: 'build', ref: `build-${index}-${'a'.repeat(500)}` })),
  );
  const delivery = aiurReworkDelivery(
    {
      ticketTranscript: vi.fn().mockResolvedValue({ events: [], nextCursor: null }),
      issue: vi.fn(),
      rework: vi.fn(),
      ticketDetail: vi.fn().mockResolvedValue({
        identifier: '42',
        title: 'Large review',
        url: 'https://github.com/owner/game/issues/42',
        state: 'closed',
        status: 'done',
        media: [],
        timeline: [],
      }),
      startAgentConversation,
    },
    'large-round',
    '2026-12-02T00:00:00Z',
  );
  const round = {
    id: 'large-round',
    gameId: 'game',
    track: 'art',
    phase: 'concept',
    category: 'art',
    round: 1,
    ticket: '42',
    sha: 'a'.repeat(40),
    media,
    postedAt: '2026-12-02T00:00:00Z',
    verdict: 'needs_work',
    notes,
    verdictAt: '2026-12-02T00:00:00Z',
    verdictSource: 'command',
    reReview: null,
  } as const;

  await delivery.rework('42', notes, round);

  const handoff = startAgentConversation.mock.calls[0]![0].text;
  expect(handoff).toContain(notes);
  expect(handoff).toContain('Deflate-raw/base64 JSON');
  expect(Buffer.byteLength(handoff)).toBeLessThanOrEqual(18_000);
});

it('keeps the QA review path active when its fixture has no ticket detail', async () => {
  const rework = vi.fn();
  const round = {
    id: 'qa-round',
    gameId: 'game',
    track: 'art',
    phase: 'concept',
    category: 'art',
    round: 1,
    ticket: 'qa-ticket',
    sha: 'a'.repeat(40),
    media: '[]',
    postedAt: '2026-12-02T00:00:00Z',
    verdict: 'needs_work',
    notes: 'QA note',
    verdictAt: '2026-12-02T00:00:00Z',
    verdictSource: 'command',
    reReview: null,
  } as const;
  const delivery = aiurReworkDelivery(
    {
      ticketTranscript: vi.fn().mockResolvedValue({ events: [], nextCursor: null }),
      issue: vi.fn(),
      rework,
      ticketDetail: vi
        .fn()
        .mockRejectedValue(new AiurHttpError(404, 'not_found', 'fixture has no ticket detail', 'qa')),
      startAgentConversation: vi.fn(),
    },
    'qa-round',
    '2026-12-02T00:00:00Z',
  );

  await delivery.rework('qa-ticket', 'QA note', round);
  expect(rework.mock.calls[0]?.[0]).toBe('qa-ticket');
  expect(rework.mock.calls[0]?.[1]).toBe('QA note');
  expect(rework.mock.calls[0]?.[2]).toMatch(/^review-round:[a-f0-9]{64}$/u);
});

it('uses distinct idempotency keys for published source tickets', async () => {
  const rework = vi.fn();
  const delivery = aiurReworkDelivery(
    {
      ticketTranscript: vi.fn().mockResolvedValue({ events: [], nextCursor: null }),
      issue: vi.fn(),
      rework,
      ticketDetail: vi.fn(async (ticket) => ({
        identifier: ticket,
        title: 'Open source ticket',
        state: 'open',
        status: 'in_progress',
        media: [],
        timeline: [],
      })),
      startAgentConversation: vi.fn(),
    },
    'publish-round',
    '2026-12-02T00:00:00Z',
  );
  const round = {
    id: 'publish-round',
    gameId: 'game',
    track: 'prototype-publish',
    phase: 'build',
    category: 'gameplay',
    round: 1,
    ticket: '42',
    sha: 'a'.repeat(40),
    media: '[]',
    sourceTickets: '["42","43"]',
    postedAt: '2026-12-02T00:00:00Z',
    verdict: 'needs_work',
    notes: 'Make the jump quicker',
    verdictAt: '2026-12-02T00:00:00Z',
    verdictSource: 'preview',
    reReview: null,
  } as const;

  await delivery.rework('42', 'feedback', round);
  await delivery.rework('43', 'feedback', round);

  expect(rework).toHaveBeenCalledTimes(2);
  expect(rework.mock.calls[0]?.[2]).not.toBe(rework.mock.calls[1]?.[2]);
});

it('matches the marker supplied for a different review action', async () => {
  const rework = vi.fn();
  const ticketTranscript = vi.fn().mockResolvedValue({
    events: [{ body: '<!-- gm-review-verdict:round-action -->', turn_id: 'old-run' }],
    nextCursor: null,
  });
  const delivery = aiurReworkDelivery(
    {
      ticketTranscript,
      issue: vi.fn(),
      rework,
      ticketDetail: vi.fn().mockResolvedValue({
        identifier: '42',
        title: 'Open ticket',
        state: 'open',
        status: 'in_progress',
        media: [],
        timeline: [],
      }),
      startAgentConversation: vi.fn(),
    },
    'round-action',
    '2026-12-02T00:00:00Z',
  );
  const round = {
    id: 'round-action',
    gameId: 'game',
    track: 'art',
    phase: 'mock',
    category: 'art',
    round: 1,
    ticket: '42',
    sha: 'a'.repeat(40),
    media: '[]',
    postedAt: '2026-12-02T00:00:00Z',
    verdict: 'needs_work',
    notes: 'Keep it blue',
    verdictAt: '2026-12-02T00:00:00Z',
    verdictSource: 'preview',
    reReview: false,
  } as const;

  await delivery.rework('42', '<!-- gm-review-changed-next:round-action -->\nContinue with build', round);

  expect(ticketTranscript).toHaveBeenCalledWith('42', undefined);
  expect(rework).toHaveBeenCalledOnce();
  expect(rework.mock.calls[0]?.[1]).toContain('Continue with build');
});
