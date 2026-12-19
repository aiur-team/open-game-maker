import { describe, expect, it, vi } from 'vitest';
import type { AiurClient } from '@ogm/aiur-client';
import { schema } from '@ogm/db';
import { makeDeps } from '../helpers.js';
import { configured } from './review-delivery-fixtures.js';
import { ids, world } from '../builds/fixtures.js';
import { postRound } from '../../src/review-rounds/store.js';
import {
  deliverReview,
  queueReviewDelivery,
  reconcileReviewDeliveries,
  coreReviewHistory,
  type ReviewDelivery,
} from '../../src/commands/review-delivery.js';

const input: ReviewDelivery = {
  source: { kind: 'game', id: 'game' },
  repo: { owner: 'owner', name: 'repo' },
  ticket: '12',
  decisionId: 'decision',
  version: 1,
  principal: 'creator',
  response: 'answer',
  text: 'Blue, with more contrast',
};
describe('review delivery', () => {
  it('retries a confirmed answer after a failed rework without delivering another answer', async () => {
    const deps = configured(makeDeps());
    deps.registry.reviewHold = vi.fn().mockResolvedValue(false);
    deps.registry.reviewLabels = vi.fn().mockResolvedValue(['agent:human-review']);
    const rework = vi.fn().mockRejectedValueOnce(new Error('offline')).mockResolvedValue(undefined);
    const decision = vi
      .fn()
      .mockResolvedValue({ answer: { actor: { kind: 'operator', id: 'creator' }, custom_response: 'answer' } });
    const ticketTranscript = vi.fn().mockResolvedValue({ events: [], nextCursor: null });
    const client = { rework, decision, ticketTranscript } as unknown as AiurClient;
    deps.aiurClientForGame = vi.fn().mockResolvedValue(client);
    const id = queueReviewDelivery(deps, input);
    await expect(deliverReview(deps, id, input, client)).rejects.toThrow('offline');
    vi.mocked(deps.registry.reviewLabels).mockResolvedValue(['agent:in-progress']);
    await reconcileReviewDeliveries(deps);
    await reconcileReviewDeliveries(deps);
    queueReviewDelivery(deps, input);
    await reconcileReviewDeliveries(deps);
    expect(rework).toHaveBeenCalledTimes(2);
    expect(rework.mock.calls[1]).toEqual(rework.mock.calls[0]);
    expect(rework).toHaveBeenLastCalledWith(
      '12',
      expect.stringContaining(input.text),
      expect.stringMatching(/^review-/),
    );
  });
  it.each(['before lookup', 'during lookup'])('messages an older round when superseded %s', async (timing) => {
    const deps = configured(world().deps, ids.game);
    deps.registry.reviewHold = vi.fn().mockResolvedValue(false);
    deps.registry.reviewLabels = vi.fn().mockResolvedValue(['agent:human-review']);
    const base = {
      gameId: ids.game,
      track: 'art',
      phase: 'mock',
      category: 'art' as const,
      ticket: '12',
      sha: 'a'.repeat(40),
      media: '[]',
    };
    postRound(deps.db, { ...base, id: 'old', round: 1, postedAt: '2026-01-01T00:00:00Z' });
    const delivery = { ...input, source: { kind: 'game' as const, id: ids.game }, reviewRoundId: 'old' };
    const rework = vi.fn().mockRejectedValue(new Error('offline'));
    const message = vi.fn().mockResolvedValue({});
    const decision = vi
      .fn()
      .mockResolvedValue({ answer: { actor: { kind: 'operator', id: 'creator' }, custom_response: 'answer' } });
    const addNew = () => postRound(deps.db, { ...base, id: 'new', round: 2, postedAt: '2026-01-02T00:00:00Z' });
    const ticketTranscript = vi.fn().mockImplementation(async () => {
      if (timing === 'during lookup') addNew();
      return { events: [], nextCursor: null };
    });
    const client = { rework, message, decision, ticketTranscript } as unknown as AiurClient;
    deps.aiurClientForGame = vi.fn().mockResolvedValue(client);
    await expect(deliverReview(deps, queueReviewDelivery(deps, delivery), delivery, client)).rejects.toThrow('offline');
    if (timing === 'before lookup') addNew();
    await reconcileReviewDeliveries(deps);
    expect(rework).toHaveBeenCalledOnce();
    expect(message).toHaveBeenCalledOnce();
  });
  it('does not duplicate a queued rework after its round is superseded', async () => {
    const deps = configured(world().deps, ids.game);
    deps.registry.reviewHold = vi.fn().mockResolvedValue(false);
    deps.registry.reviewLabels = vi.fn().mockResolvedValue(['agent:human-review']);
    const base = {
      gameId: ids.game,
      track: 'art',
      phase: 'mock',
      category: 'art' as const,
      ticket: '12',
      sha: 'a'.repeat(40),
      media: '[]',
    };
    postRound(deps.db, { ...base, id: 'old', round: 1, postedAt: '2026-01-01T00:00:00Z' });
    const delivery = { ...input, source: { kind: 'game' as const, id: ids.game }, reviewRoundId: 'old' };
    const rework = vi.fn().mockRejectedValue(new Error('response lost'));
    const message = vi.fn().mockResolvedValue({});
    const issue = vi.fn().mockResolvedValue({ status: 'idle', running: null, queue: { depth: 1 } });
    const ticketTranscript = vi
      .fn()
      .mockImplementation(async () => ({ events: [{ body: rework.mock.calls[0]![1] }], nextCursor: null }));
    const decision = vi
      .fn()
      .mockResolvedValue({ answer: { actor: { kind: 'operator', id: 'creator' }, custom_response: 'answer' } });
    const client = { rework, message, issue, ticketTranscript, decision } as unknown as AiurClient;
    deps.aiurClientForGame = vi.fn().mockResolvedValue(client);
    await expect(deliverReview(deps, queueReviewDelivery(deps, delivery), delivery, client)).rejects.toThrow(
      'response lost',
    );
    postRound(deps.db, { ...base, id: 'new', round: 2, postedAt: '2026-01-02T00:00:00Z' });
    await reconcileReviewDeliveries(deps);
    expect(rework).toHaveBeenCalledOnce();
    expect(message).not.toHaveBeenCalled();
    expect(
      deps.db
        .select()
        .from(schema.appMeta)
        .all()
        .some((row) => row.key.startsWith('command:review-delivery:')),
    ).toBe(true);
  });
  it('retains incomplete answer projections and rejects a confirmed competing answer', async () => {
    const deps = configured(makeDeps());
    deps.registry.reviewHold = vi.fn().mockResolvedValue(false);
    deps.registry.reviewLabels = vi.fn().mockResolvedValue(['agent:in-progress']);
    const message = vi.fn().mockResolvedValue({});
    const decision = vi
      .fn()
      .mockResolvedValueOnce({ answer: {} })
      .mockResolvedValueOnce({ answer: { actor: { kind: 'operator', id: 'creator' }, custom_response: 'answer' } });
    deps.aiurClientForGame = vi.fn().mockResolvedValue({ decision, message });
    queueReviewDelivery(deps, input);
    await reconcileReviewDeliveries(deps);
    expect(message).not.toHaveBeenCalled();
    await reconcileReviewDeliveries(deps);
    expect(message).toHaveBeenCalledOnce();
    const other = { ...input, decisionId: 'other' };
    decision.mockResolvedValue({
      answer: { actor: { kind: 'operator', id: 'someone-else' }, custom_response: 'answer' },
    });
    queueReviewDelivery(deps, other);
    await reconcileReviewDeliveries(deps);
    await reconcileReviewDeliveries(deps);
    expect(message).toHaveBeenCalledOnce();
  });
  it('sends a running worker an idempotent message', async () => {
    const deps = configured(makeDeps());
    deps.registry.reviewHold = vi.fn().mockResolvedValue(false);
    deps.registry.reviewLabels = vi.fn().mockResolvedValue(['agent:in-progress']);
    const message = vi.fn().mockResolvedValue({});
    const client = { message } as unknown as AiurClient;
    const id = queueReviewDelivery(deps, input);
    await deliverReview(deps, id, input, client);
    expect(message).toHaveBeenCalledWith('12', input.text, expect.stringMatching(/^review-/), expect.any(AbortSignal));
  });
  it('does not repeat a rework already consumed after a lost response', async () => {
    const deps = configured(makeDeps());
    deps.registry.reviewHold = vi.fn().mockResolvedValue(false);
    deps.registry.reviewLabels = vi.fn().mockResolvedValue(['agent:human-review']);
    const rework = vi.fn().mockRejectedValue(new Error('response lost'));
    const decision = vi
      .fn()
      .mockResolvedValue({ answer: { actor: { kind: 'operator', id: 'creator' }, custom_response: 'answer' } });
    const ticketTranscript = vi.fn().mockImplementation(async () => ({
      events: [{ body: rework.mock.calls[0]![1], turn_id: 'run-1' }],
      nextCursor: null,
    }));
    const client = { rework, decision, ticketTranscript } as unknown as AiurClient;
    deps.aiurClientForGame = vi.fn().mockResolvedValue(client);
    await expect(deliverReview(deps, queueReviewDelivery(deps, input), input, client)).rejects.toThrow('response lost');
    await reconcileReviewDeliveries(deps);
    await reconcileReviewDeliveries(deps);
    expect(rework).toHaveBeenCalledOnce();
  });
  it('keeps core review history scoped to its repository', async () => {
    const deps = configured(makeDeps());
    deps.registry.reviewHold = vi.fn().mockResolvedValue(false);
    deps.registry.reviewLabels = vi.fn().mockResolvedValue(['agent:in-progress']);
    const core = { ...input, source: { kind: 'core' as const, id: 'core' } };
    const client = { message: vi.fn().mockResolvedValue({}) } as unknown as AiurClient;
    await deliverReview(deps, queueReviewDelivery(deps, core), core, client);
    expect(coreReviewHistory(deps, 'core', core.repo, core.ticket)).toHaveLength(1);
    expect(coreReviewHistory(deps, 'core', { owner: 'owner', name: 'other' }, core.ticket)).toHaveLength(0);
  });
});
