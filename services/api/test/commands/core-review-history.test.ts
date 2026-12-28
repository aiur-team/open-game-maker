import { expect, it, vi } from 'vitest';
import type { AiurClient } from '@ogm/aiur-client';
import { makeDeps } from '../helpers.js';
import { configured } from './review-delivery-fixtures.js';
import {
  coreReviewHistory,
  deliverReview,
  queueReviewDelivery,
  type ReviewDelivery,
} from '../../src/commands/review-delivery.js';

it('recovers unambiguous core choices from the stored review and scopes them to the ticket', async () => {
  const deps = configured(makeDeps());
  deps.registry.reviewHold = vi.fn().mockResolvedValue(false);
  deps.registry.reviewLabels = vi.fn().mockResolvedValue(['agent:in-progress']);
  const core: ReviewDelivery = {
    source: { kind: 'core', id: 'core' },
    repo: { owner: 'owner', name: 'repo' },
    ticket: '12',
    decisionId: 'decision',
    version: 1,
    principal: 'creator',
    response: JSON.stringify({
      kind: 'question_answers',
      answers: [{ option_id: 'blue', verdict: 'like' }],
      reReview: false,
    }),
    text: 'Creator review:\nLiked Blue',
  };
  const ambiguous = { ...core, decisionId: 'another', response: 'answer', text: 'Liked Blue\nLiked Gold' };
  const noted = {
    ...core,
    decisionId: 'noted',
    response: JSON.stringify({
      kind: 'question_answers',
      answers: [{ option_id: 'blue', verdict: 'like', note: 'soft\nshadows' }],
      notes: 'Keep this\nplease',
      reReview: true,
    }),
    text: 'Creator review:\nLiked Blue: morning\nmist: soft\nshadows\nKeep this\nplease\nRe-review requested.',
  };
  const mismatch = { ...noted, decisionId: 'mismatch', text: `${noted.text} changed` };
  const client = { message: vi.fn().mockResolvedValue({}) } as unknown as AiurClient;
  for (const item of [core, ambiguous, noted, mismatch])
    await deliverReview(deps, queueReviewDelivery(deps, item), item, client);
  expect(coreReviewHistory(deps, 'core', core.repo, core.ticket)).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ review: { decisionId: 'decision', version: 1, selectedLabel: 'Blue' } }),
      expect.objectContaining({ review: { decisionId: 'another', version: 1 } }),
      expect.objectContaining({ review: { decisionId: 'noted', version: 1, selectedLabel: 'Blue: morning\nmist' } }),
      expect.objectContaining({ review: { decisionId: 'mismatch', version: 1 } }),
    ]),
  );
  expect(coreReviewHistory(deps, 'core', { owner: 'owner', name: 'other' }, '12')).toHaveLength(0);
  expect(coreReviewHistory(deps, 'pc', core.repo, '12')).toHaveLength(0);
  expect(coreReviewHistory(deps, 'core', core.repo, '13')).toHaveLength(0);
});
