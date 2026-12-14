import { describe, expect, it, vi } from 'vitest';

import { AiurHttpError, AiurUnavailableError } from '@ogm/aiur-client';
import { CREATOR_AUDIENCE_MARKER } from '@ogm/contracts';

import {
  createDraftScopeAssistant,
  createDraftScopeTicket,
  DRAFT_AIUR_BUDGET_MS,
  DraftScopeNotDispatched,
} from '../../src/new-game/draft-assistant.js';
import { makeDeps } from '../helpers.js';

const CHOICES = {
  genre: 'platformer',
  vibe: 'cozy',
  family: 'chunky-low-poly',
  world: 'island',
  players: 'single',
  pov: 'isometric',
} as const;

/** A clock that only moves when the code under test sleeps, plus the time each aiur call takes. */
function fakeClock(callMs = 0) {
  let t = 0;
  return {
    now: () => t,
    sleep: async (ms: number) => {
      t += ms;
    },
    spend: () => {
      t += callMs;
    },
  };
}

// The creator's phone reaches this through Netlify's /api proxy, which drops any request after 26 s (Kevin's New Game
// attempts on 2026-12-09 took 39–46 s while the shared daemon stalled, and his phone showed "lost the conversation").
describe('draft scope ticket under a stalled daemon', () => {
  const issues = () => ({
    create: vi.fn().mockResolvedValue({ number: 50, url: '' }),
    ensureLabel: vi.fn().mockResolvedValue(undefined),
    findByMarkers: vi.fn().mockResolvedValue(null),
    close: vi.fn().mockResolvedValue(undefined),
  });

  it('retries a stalled spend-cap write and dispatches once the daemon answers', async () => {
    const clock = fakeClock(500);
    const setSpendCap = vi
      .fn()
      .mockImplementationOnce(async () => {
        clock.spend();
        throw new AiurUnavailableError('http://127.0.0.1:4011', new Error('timeout'));
      })
      .mockImplementationOnce(async () => {
        clock.spend();
        throw new AiurHttpError(404, 'ticket_not_found', 'Ticket not found', 'http://127.0.0.1:4011');
      })
      .mockResolvedValue({ state: 'active', cap_amount: '1.000000' });
    const enqueueTodo = vi.fn().mockResolvedValue(undefined);

    const result = await createDraftScopeTicket({
      repo: 'owner/instance',
      draftId: 'd_stall',
      hardCapMicroUsd: 1_000_000,
      choices: CHOICES,
      issues: issues(),
      aiur: { setSpendCap, enqueueTodo },
      sleep: clock.sleep,
      now: clock.now,
    });

    expect(result.ticket).toBe('50');
    expect(setSpendCap).toHaveBeenCalledTimes(3);
    expect(enqueueTodo).toHaveBeenCalledOnce();
  });

  it('gives up inside the budget so the answer beats the proxy, and never dispatches uncapped', async () => {
    const clock = fakeClock(4_000);
    const starts: number[] = [];
    const setSpendCap = vi.fn(async () => {
      starts.push(clock.now());
      clock.spend();
      throw new AiurHttpError(503, 'spend_cap_unavailable', 'Ticket spend caps are unavailable', 'x');
    });
    const enqueueTodo = vi.fn();
    const ticketIssues = issues();

    await expect(
      createDraftScopeTicket({
        repo: 'owner/instance',
        draftId: 'd_down',
        hardCapMicroUsd: 1_000_000,
        choices: CHOICES,
        issues: ticketIssues,
        aiur: { setSpendCap, enqueueTodo },
        sleep: clock.sleep,
        now: clock.now,
      }),
    ).rejects.toBeInstanceOf(DraftScopeNotDispatched);
    // Every attempt starts inside the budget (each call is also cut at what is left of it), with room to spare.
    expect(starts.length).toBeGreaterThan(1);
    expect(Math.max(...starts)).toBeLessThan(DRAFT_AIUR_BUDGET_MS);
    expect(DRAFT_AIUR_BUDGET_MS).toBeLessThan(26_000 / 2);
    expect(enqueueTodo).not.toHaveBeenCalled();
    expect(ticketIssues.close).toHaveBeenCalledWith('owner/instance', 50);
  });

  it('does not retry a refusal that a retry cannot change', async () => {
    const clock = fakeClock();
    const setSpendCap = vi.fn(async () => {
      throw new AiurHttpError(409, 'spend_cap_exhausted', 'An exhausted cap cannot be changed', 'x');
    });
    await expect(
      createDraftScopeTicket({
        repo: 'owner/instance',
        draftId: 'd_exhausted',
        hardCapMicroUsd: 1_000_000,
        choices: CHOICES,
        issues: issues(),
        aiur: { setSpendCap, enqueueTodo: vi.fn() },
        sleep: clock.sleep,
        now: clock.now,
      }),
    ).rejects.toBeInstanceOf(DraftScopeNotDispatched);
    expect(setSpendCap).toHaveBeenCalledOnce();
  });
});

describe('draft scope assistant ticket', () => {
  it('marks an unavailable daemon as definitely not dispatched', async () => {
    const deps = makeDeps();
    const assistant = createDraftScopeAssistant({
      db: deps.db,
      repo: 'owner/instance',
      clientForSlug: async () => null,
      issues: {
        create: vi.fn(),
        ensureLabel: vi.fn(),
        findByMarkers: vi.fn(),
        close: vi.fn(),
        setStateLabel: vi.fn(),
        labels: vi.fn(),
      },
    });
    await expect(
      assistant.create({
        draftId: 'd_unavailable',
        hardCapMicroUsd: 1_000_000,
        choices: {
          genre: 'platformer',
          vibe: 'cozy',
          family: 'chunky-low-poly',
          world: 'island',
          players: 'single',
          pov: 'isometric',
        },
      }),
    ).rejects.toBeInstanceOf(DraftScopeNotDispatched);
  });
  it('does not dispatch when the spend cap cannot be verified', async () => {
    const close = vi.fn().mockResolvedValue(undefined);
    const enqueueTodo = vi.fn();
    await expect(
      createDraftScopeTicket({
        repo: 'owner/instance',
        draftId: 'd_uncapped',
        hardCapMicroUsd: 1_000_000,
        choices: {
          genre: 'platformer',
          vibe: 'cozy',
          family: 'chunky-low-poly',
          world: 'island',
          players: 'single',
          pov: 'isometric',
        },
        issues: {
          create: vi.fn().mockResolvedValue({ number: 45, url: '' }),
          ensureLabel: vi.fn(),
          findByMarkers: vi.fn().mockResolvedValue(null),
          close,
        },
        aiur: {
          enqueueTodo,
          setSpendCap: vi.fn().mockResolvedValue({ state: 'budget_exhausted', cap_amount: '1.000000' }),
        },
      }),
    ).rejects.toThrow('draft_scope_cap_unavailable');
    expect(enqueueTodo).not.toHaveBeenCalled();
    expect(close).toHaveBeenCalledWith('owner/instance', 45);
  });
  it('creates a scope-only shared ticket without game repository or commit work', async () => {
    const create = vi.fn().mockResolvedValue({ number: 42, url: 'https://example.test/issues/42' });
    const ensureLabel = vi.fn().mockResolvedValue(undefined);
    const findByMarkers = vi.fn().mockResolvedValue(null);
    const close = vi.fn().mockResolvedValue(undefined);
    const enqueueTodo = vi.fn().mockResolvedValue(undefined);
    const setSpendCap = vi.fn().mockResolvedValue({ state: 'active', cap_amount: '1.000000' });
    const beforeDispatch = vi.fn();

    const result = await createDraftScopeTicket({
      repo: 'owner/instance',
      draftId: 'd_draft-1',
      hardCapMicroUsd: 1_000_000,
      offerQuickReplies: true,
      beforeDispatch,
      choices: {
        genre: 'platformer',
        vibe: 'cozy',
        family: 'chunky-low-poly',
        world: 'island',
        players: 'single',
        pov: 'isometric',
      },
      issues: { create, ensureLabel, findByMarkers, close },
      aiur: { enqueueTodo, setSpendCap },
    });

    expect(result).toEqual({ repo: 'owner/instance', ticket: '42' });
    expect(create).toHaveBeenCalledWith(
      'owner/instance',
      expect.objectContaining({
        labels: ['complexity:1', 'feature:gm-d_draft-1'],
        body: expect.stringContaining('Do not create or modify files, branches, commits, or pull requests.'),
      }),
    );
    expect(create.mock.calls[0]?.[1].body).toContain('`kind: "native_question"`, `audience: "creator"`');
    expect(create.mock.calls[0]?.[1].body).toContain(`long_context_markdown: "${CREATOR_AUDIENCE_MARKER}"`);
    expect(ensureLabel).toHaveBeenCalledWith(
      'owner/instance',
      'feature:gm-d_draft-1',
      '0e8a16',
      'Temporary scope session',
    );
    expect(enqueueTodo).toHaveBeenCalledWith(['42'], expect.any(AbortSignal));
    expect(setSpendCap).toHaveBeenCalledWith('42', '1.000000', expect.any(AbortSignal));
    expect(setSpendCap.mock.invocationCallOrder[0]).toBeLessThan(enqueueTodo.mock.invocationCallOrder[0]!);
    expect(beforeDispatch.mock.invocationCallOrder[0]).toBeLessThan(enqueueTodo.mock.invocationCallOrder[0]!);
  });

  it('reuses an issue and relies on Aiur to hold dispatch while usage is unavailable', async () => {
    const create = vi.fn();
    const enqueueTodo = vi.fn().mockResolvedValue(undefined);
    const setSpendCap = vi.fn().mockResolvedValue({ state: 'unavailable', cap_amount: '1.000000' });

    const result = await createDraftScopeTicket({
      repo: 'owner/instance',
      draftId: 'd_draft-2',
      hardCapMicroUsd: 1_000_000,
      choices: {
        genre: 'platformer',
        vibe: 'cozy',
        family: 'chunky-low-poly',
        world: 'island',
        players: 'single',
        pov: 'isometric',
      },
      issues: {
        create,
        ensureLabel: vi.fn().mockResolvedValue(undefined),
        findByMarkers: vi.fn().mockResolvedValue({ number: 43, url: '', labels: [] }),
        close: vi.fn().mockResolvedValue(undefined),
      },
      aiur: { enqueueTodo, setSpendCap },
    });

    expect(result.ticket).toBe('43');
    expect(create).not.toHaveBeenCalled();
    expect(enqueueTodo).toHaveBeenCalledWith(['43'], expect.any(AbortSignal));
  });

  it('leaves an indeterminate dispatch for the caller to cancel before closing', async () => {
    const close = vi.fn().mockResolvedValue(undefined);
    const enqueueTodo = vi.fn().mockRejectedValue(new Error('dispatch unavailable'));
    const setSpendCap = vi.fn().mockResolvedValue({ state: 'active', cap_amount: '1.000000' });

    await expect(
      createDraftScopeTicket({
        repo: 'owner/instance',
        draftId: 'd_draft-3',
        hardCapMicroUsd: 1_000_000,
        choices: {
          genre: 'platformer',
          vibe: 'cozy',
          family: 'chunky-low-poly',
          world: 'island',
          players: 'single',
          pov: 'isometric',
        },
        issues: {
          create: vi.fn().mockResolvedValue({ number: 44, url: '' }),
          ensureLabel: vi.fn().mockResolvedValue(undefined),
          findByMarkers: vi.fn().mockResolvedValue(null),
          close,
        },
        aiur: { enqueueTodo, setSpendCap },
      }),
    ).rejects.toMatchObject({ message: 'draft_scope_dispatch_unconfirmed', ticket: '44' });

    expect(close).not.toHaveBeenCalled();
  });
});
