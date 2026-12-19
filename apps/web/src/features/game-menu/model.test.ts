import { describe, expect, it } from 'vitest';

import type { EnergyView, MemberJob } from '@ogm/contracts/browser';

import type { WorkerBuild } from '../worker-builds/BuildTracker';
import type { ReviewCommand } from '../worker-builds/review-command';
import type { WorkerReview } from '../worker-builds/useWorkerReviews';
import { DONE_VISIBLE_MS, energyCards, reviewCards, workRows } from './model';
import { taskFeedRows } from './taskFeedRows';
import { BLOBS, roundFixture, taskFixture } from '../../app/task-fixtures.testing';

const NOW = Date.parse('2026-11-24T12:00:00Z');

it('keeps a linked Command with an extra option as a Command card', () => {
  const task = taskFixture({
    game_id: BLOBS,
    game_title: 'Blobs',
    decision_id: 'three',
    ticket: '3',
    title: 'Review',
    question: 'Which next?',
    review_round_id: 'r',
    text_only: false,
    options: [
      { id: 'approved', label: 'Approve' },
      { id: 'needs_work', label: 'Needs work' },
      { id: 'hold', label: 'Hold' },
    ],
  });
  const result = taskFeedRows([task], [roundFixture(BLOBS, 'Which next?')]);
  expect(result.reviews).toEqual([]);
  expect(result.commands[0]?.options.map((option) => option.id)).toEqual(['approved', 'needs_work', 'hold']);
});

function worker(ticket: string, extra: Partial<WorkerBuild> = {}): WorkerBuild {
  return { ticket: `g1:${ticket}`, title: `Ticket ${ticket}`, percent: null, etaSeconds: null, ...extra };
}

function job(id: string, extra: Partial<MemberJob> = {}): MemberJob {
  return {
    id,
    gameId: 'g1',
    state: 'running',
    aiurIssueNumber: null,
    updatedAt: '2026-11-24T11:59:00Z',
    plan: { title: `Job ${id}` },
    ...extra,
  } as MemberJob;
}

describe('edit menu work rows (#1326)', () => {
  it('puts what waits on the creator first, then the furthest along', () => {
    const rows = workRows(
      'g1',
      [worker('22', { percent: 64 }), worker('41', { percent: 90 }), worker('969', { percent: 80 })],
      [],
      new Set(['969']),
      NOW,
    );
    expect(rows.map((row) => [row.ticket, row.state])).toEqual([
      ['969', 'wait'],
      ['41', 'work'],
      ['22', 'work'],
    ]);
  });

  it('keeps review-waiting work visible in status and other games in their own menus', () => {
    const rows = workRows(
      'g1',
      [worker('16', { state: 'human-review' }), { ...worker('5'), ticket: 'g2:5' }, worker('7')],
      [],
      new Set(),
      NOW,
    );
    expect(rows.map((row) => [row.ticket, row.state])).toEqual([
      ['16', 'wait'],
      ['7', 'work'],
    ]);
  });

  it('shows a waiting ticket once in status when a job owns it', () => {
    const rows = workRows(
      'g1',
      [worker('16', { state: 'human-review' })],
      [job('j16', { aiurIssueNumber: 16, stageText: 'Ready for review' })],
      new Set(),
      NOW,
    );
    expect(rows).toEqual([expect.objectContaining({ ticket: '16', jobId: 'j16', state: 'wait' })]);
  });

  it("opens the owning job's chat and waits while the job asks something", () => {
    const rows = workRows(
      'g1',
      [worker('41', { percent: 55 })],
      [job('j41', { aiurIssueNumber: 41, stageText: 'Placing trees', openRequestCount: 1 })],
      new Set(),
      NOW,
    );
    expect(rows).toEqual([expect.objectContaining({ ticket: '41', jobId: 'j41', state: 'wait', percent: 55 })]);
  });

  it('shows a job no worker lists yet, and a finished one only for a few minutes', () => {
    const fresh = new Date(NOW - 60_000).toISOString();
    const stale = new Date(NOW - DONE_VISIBLE_MS - 1).toISOString();
    const rows = workRows(
      'g1',
      [],
      [
        job('queued', { state: 'queued', progressPercent: 0 }),
        job('landed', { state: 'done', terminalAt: fresh }),
        job('old', { state: 'done', terminalAt: stale }),
        job('broke', { state: 'failed', terminalAt: fresh }),
        job('other', { gameId: 'g2' }),
      ],
      new Set(),
      NOW,
    );
    expect(rows.map((row) => [row.jobId, row.state, row.percent])).toEqual([
      ['queued', 'work', 0],
      ['landed', 'done', 100],
    ]);
  });
});

describe('edit menu review cards (#1326)', () => {
  it('uses the round question instead of the ticket title, with a still and a play marker', () => {
    const reviews: WorkerReview[] = [
      {
        kind: 'round',
        gameId: 'g1',
        round: {
          id: 'r1',
          ticket: '16',
          question: 'Orbs?',
          media: [{ kind: 'still', url: 'https://x/still.png' }],
        },
      },
      {
        kind: 'round',
        gameId: 'g1',
        round: { id: 'r2', ticket: '22', question: null, sliceUrl: 'https://x/slice', media: [] },
      },
    ];
    const cards = reviewCards(reviews, [], []);
    expect(cards.map(({ title, sub, image }) => ({ title, sub, image }))).toEqual([
      { title: 'Orbs?', sub: 'Review', image: 'https://x/still.png' },
      { title: 'Review this round', sub: 'Play', image: undefined },
    ]);
  });

  it('uses the first review image or clip instead of a target or later still', () => {
    const review: WorkerReview = {
      kind: 'round',
      gameId: 'g1',
      round: {
        id: 'r',
        ticket: '12',
        question: 'Ready?',
        media: [
          { kind: 'still', role: 'target', url: '/target.png' },
          { kind: 'clip', url: '/clip.mp4' },
          { kind: 'still', url: '/later.png' },
        ],
      },
    };
    expect(reviewCards([review], [], [])[0]?.image).toBe('/clip.mp4');
  });

  it('shows just the first question when a round asks several', () => {
    const review: WorkerReview = {
      kind: 'round',
      gameId: 'g',
      round: { id: 'r', ticket: '1', question: 'Is this ready? Should it be blue?', media: [] },
    };
    expect(reviewCards([review], [], [])[0]?.title).toBe('Is this ready?');
  });

  it("shows a decision's first picture and option count", () => {
    const command = {
      game_id: 'g1',
      decision_id: 'd1',
      ticket: '969',
      title: 'Lighting',
      summary: 'Dusk and torch',
      question: 'Dusk and torch',
      options: [
        { id: 'a', label: 'Warm', media: { url: 'https://x/a.png', width: 1, height: 1 } },
        { id: 'b', label: 'Cool' },
      ],
    } as unknown as ReviewCommand;
    expect(reviewCards([], [command], [])).toEqual([
      expect.objectContaining({ title: 'Dusk and torch', sub: '2 options', image: 'https://x/a.png' }),
    ]);
  });

  it('shows a linked round and command only once', () => {
    const review: WorkerReview = {
      kind: 'round',
      gameId: 'g1',
      round: { id: 'r', ticket: '42', question: 'Ready?', decisionIds: ['d1'], media: [] },
    };
    const command = {
      game_id: 'g1',
      decision_id: 'd1',
      review_round_id: 'r',
      ticket: '42',
      title: 'Internal title',
      options: [],
    } as unknown as ReviewCommand;
    expect(reviewCards([review], [command], [])).toHaveLength(1);
  });
});

describe('edit menu energy (#1326)', () => {
  const base: EnergyView = {
    level: 'healthy',
    preference: 'balanced',
    windows: [{ window: 'week', usedPercent: 40, resetsAt: '2026-11-27T09:00:00Z' }],
    services: [],
    sources: [],
  };

  it('shows provider readings when there are any, and a stale one as unknown', () => {
    const view: EnergyView = {
      ...base,
      sources: [
        {
          id: 'claude:week',
          label: 'Claude',
          usedPercent: 62,
          resetsAt: null,
          basis: 'reported',
          observedAt: null,
          stale: false,
        },
        {
          id: 'codex:week',
          label: 'Codex',
          usedPercent: 91,
          resetsAt: null,
          basis: 'reported',
          observedAt: null,
          stale: true,
        },
      ],
    };
    expect(energyCards(view).map(({ name, usedPercent }) => [name, usedPercent])).toEqual([
      ['Claude', 62],
      ['Codex', null],
    ]);
  });

  it('does not present aggregate build windows as resources', () => {
    expect(energyCards(base)).toEqual([]);
    expect(energyCards(undefined)).toEqual([]);
  });

  it('reads an Energy payload written before provider sources existed', () => {
    /* The client doesn't parse the response, so an older API's payload reaches the menu without `sources`; the editor
       crashed on it. */
    const legacy: Partial<EnergyView> = { ...base };
    delete legacy.sources;
    expect(energyCards(legacy as EnergyView)).toEqual([]);
  });
});
