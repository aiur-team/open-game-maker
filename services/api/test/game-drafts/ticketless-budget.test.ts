import { schema } from '@ogm/db';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { AppDeps } from '../../src/app/types.js';
import { allowanceRemaining, platformDayTotal } from '../../src/budget/allowance.js';
import { insertChatRow, listSince } from '../../src/build-chat/store.js';
import { energySource } from '../../src/energy/source.js';
import { writeLimits } from '../../src/energy/store.js';
import { startDraftCleanup } from '../../src/game-drafts/cleanup.js';
import { DRAFT_ALLOWANCE_TEXT, DRAFT_TURN_MAX_MICRO_USD } from '../../src/new-game/draft-budget.js';
import type { DraftReply } from '../../src/new-game/draft-conversation.js';
import { gameDrafts } from '../../src/new-game/drafts.js';
import { agreedBody, headers, setup, user } from './ticketless-setup.js';

const TODAY = new Date('2026-12-16T07:59:00.000Z'); // Tuesday 23:59 in Los Angeles.
const TOMORROW = new Date('2026-12-16T08:01:00.000Z');

// Only one maker exists in this fixture. Each budget view must count that maker's same daily spend.
function expectSpend(deps: AppDeps, expected: number, now = new Date()) {
  const defaults = {
    dailyAllowanceMicroUsd: deps.config.defaultDailyAllowanceMicroUsd,
    resetZone: deps.config.resetZoneDefault,
  };
  const allowance = allowanceRemaining({ db: deps.db, userId: user.userId, now, defaults });
  expect(allowance.remainingMicroUsd).toBe(defaults.dailyAllowanceMicroUsd - expected);
  expect(platformDayTotal(deps.db, now, defaults)).toBe(expected);
  expect(energySource({ db: deps.db, zone: defaults.resetZone }).snapshot(now).usage.day).toBe(expected);
}

afterEach(() => vi.useRealTimers());

describe('ticketless draft daily allowance', () => {
  it('admits five short drafts even after the first three have been abandoned', async () => {
    const { deps, app, answer, start, agentTexts } = await setup();
    answer.mockImplementation(async ({ charge }) => {
      charge(4_000);
      charge(6_000); // A parse retry also spends within the same turn.
      return { reply: 'Tell me more.' };
    });

    for (let attempt = 0; attempt < 5; attempt += 1) {
      const { draftId, jobId } = await start();
      await vi.waitFor(() => expect(agentTexts(jobId)).toHaveLength(1));
      const response = await app.request(`/api/v1/game-drafts/${draftId}/abandon`, { method: 'POST', headers });
      expect(response.status).toBe(204);
      expectSpend(deps, (attempt + 1) * 10_000);
    }
    expect(answer).toHaveBeenCalledTimes(5);
    expect(deps.db.select().from(schema.draftTurnCharges).all()).toHaveLength(5);
  }, 120_000);

  it('charges the day each turn began and leaves an overnight idle draft free the next day', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: TODAY });
    const { deps, answer, start, say, agentTexts } = await setup();
    answer.mockImplementation(async ({ charge }) => {
      charge(20_000);
      return { reply: 'Tell me more.' };
    });
    const { draftId, jobId } = await start();
    await vi.waitFor(() => expect(agentTexts(jobId)).toHaveLength(1));
    expectSpend(deps, 20_000);

    vi.setSystemTime(TOMORROW);
    expect(gameDrafts.get(deps.db, draftId)?.status).toBe('open');
    expectSpend(deps, 0);
    expect((await say(jobId, 'A bakery with dragons.')).status).toBe(201);
    await vi.waitFor(() => expect(agentTexts(jobId)).toHaveLength(2));

    expectSpend(deps, 20_000);
    expectSpend(deps, 20_000, TODAY);
    expect(deps.db.select().from(schema.draftTurnCharges).all()).toMatchObject([
      { draftId, startedAt: TODAY.toISOString(), costMicroUsd: 20_000 },
      { draftId, startedAt: TOMORROW.toISOString(), costMicroUsd: 20_000 },
    ]);
  }, 120_000);

  it('refuses a new draft at genuine exhaustion, keeps a mid-chat conversation and resumes after reset', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: TODAY });
    const { deps, answer, requestStart, start, say, agentTexts } = await setup();
    deps.config.defaultDailyAllowanceMicroUsd = DRAFT_TURN_MAX_MICRO_USD;
    answer.mockImplementation(async ({ charge }) => {
      charge(DRAFT_TURN_MAX_MICRO_USD);
      return { reply: 'Tell me more.' };
    });
    answer.mockImplementationOnce(async ({ charge }) => {
      charge(DRAFT_TURN_MAX_MICRO_USD);
      return { reply: 'The plan is ready.', scope: agreedBody as DraftReply['scope'] };
    });
    const { draftId, jobId } = await start();
    await vi.waitFor(() => expect(agentTexts(jobId)).toHaveLength(1));
    expectSpend(deps, DRAFT_TURN_MAX_MICRO_USD);
    expect(gameDrafts.get(deps.db, draftId)?.status).toBe('agreed');

    const refused = await requestStart();
    expect(refused.status).toBe(402);
    expect(await refused.json()).toMatchObject({ error: 'allowance_exceeded' });
    expect((await say(jobId, 'A bakery with dragons.')).status).toBe(201);
    await vi.waitFor(() => expect(agentTexts(jobId)).toEqual(['The plan is ready.', DRAFT_ALLOWANCE_TEXT]));
    expect(answer).toHaveBeenCalledTimes(1);
    expect(gameDrafts.get(deps.db, draftId)).toMatchObject({ status: 'open', scope: null });
    expect(deps.db.select().from(schema.draftTurnCharges).all()).toHaveLength(1);

    vi.setSystemTime(TOMORROW);
    expect((await say(jobId, 'Let us continue.')).status).toBe(201);
    await vi.waitFor(() => expect(agentTexts(jobId)).toHaveLength(3));
    expect(answer).toHaveBeenCalledTimes(2);
    expect(answer.mock.calls[1]![0].turns).toContainEqual({ who: 'creator', text: 'A bakery with dragons.' });
    expectSpend(deps, DRAFT_TURN_MAX_MICRO_USD);
  }, 120_000);
});

describe('ticketless draft concurrent reservations', () => {
  it('atomically reserves space for just one of two simultaneous opening turns', async () => {
    const { deps, answer, requestStart, agentTexts } = await setup();
    deps.config.defaultDailyAllowanceMicroUsd = DRAFT_TURN_MAX_MICRO_USD;
    const held = Promise.withResolvers<void>();
    answer.mockImplementation(async ({ charge }) => {
      await held.promise;
      charge(20_000);
      return { reply: 'Tell me more.' };
    });

    let jobId: string;
    try {
      const responses = await Promise.all([requestStart(), requestStart()]);
      expect(responses.map(({ status }) => status).sort()).toEqual([201, 402]);
      const accepted = responses.find(({ status }) => status === 201)!;
      ({ jobId } = (await accepted.json()) as { jobId: string });
      await vi.waitFor(() => expect(answer).toHaveBeenCalledTimes(1));
      expectSpend(deps, DRAFT_TURN_MAX_MICRO_USD);
      expect(deps.db.select().from(schema.draftBudget).all()).toHaveLength(1);
    } finally {
      held.resolve();
    }
    await vi.waitFor(() => expect(agentTexts(jobId)).toHaveLength(1));
    expectSpend(deps, 20_000);
  }, 120_000);

  it('does not overspend when two existing drafts send new turns together', async () => {
    const { deps, answer, start, say, agentTexts } = await setup();
    deps.config.defaultDailyAllowanceMicroUsd = 200_000;
    answer.mockImplementation(async ({ charge }) => {
      charge(40_000);
      return { reply: 'Tell me more.' };
    });
    const first = await start();
    await vi.waitFor(() => expect(agentTexts(first.jobId)).toHaveLength(1));
    const second = await start();
    await vi.waitFor(() => expect(agentTexts(second.jobId)).toHaveLength(1));
    expectSpend(deps, 80_000);

    const held = Promise.withResolvers<void>();
    answer.mockImplementation(async ({ charge }) => {
      await held.promise;
      charge(DRAFT_TURN_MAX_MICRO_USD);
      return { reply: 'One more detail.' };
    });
    try {
      const responses = await Promise.all([say(first.jobId, 'One.'), say(second.jobId, 'Two.')]);
      expect(responses.map(({ status }) => status)).toEqual([201, 201]);
      await vi.waitFor(() => {
        expect(answer).toHaveBeenCalledTimes(3);
        expect([...agentTexts(first.jobId), ...agentTexts(second.jobId)]).toContain(DRAFT_ALLOWANCE_TEXT);
      });
      expectSpend(deps, 180_000);
    } finally {
      held.resolve();
    }
    await vi.waitFor(() => expect(agentTexts(first.jobId).length + agentTexts(second.jobId).length).toBe(4));
    expectSpend(deps, 180_000);
    expect(answer).toHaveBeenCalledTimes(3);
    expect(deps.db.select().from(schema.draftTurnCharges).all()).toHaveLength(3);
  }, 120_000);
});

describe('ticketless draft restart recovery', () => {
  it('keeps the maximum cost of an interrupted turn when restart answers its message again', async () => {
    const { deps, answer, start, agentTexts } = await setup();
    answer.mockImplementation(async ({ charge }) => {
      charge(20_000);
      return { reply: 'Tell me more.' };
    });
    const { draftId, jobId } = await start();
    await vi.waitFor(() => expect(agentTexts(jobId)).toHaveLength(1));

    // The API stopped after accepting this message and reserving its turn, before recording the result.
    insertChatRow(deps.sqlite, {
      id: 'm_interrupted',
      jobId,
      actor: 'creator',
      kind: 'text',
      text: 'Add a dragon.',
      mirrorState: 'sent',
    });
    const interrupted = {
      id: 'interrupted',
      draftId,
      startedAt: new Date().toISOString(),
      costMicroUsd: DRAFT_TURN_MAX_MICRO_USD,
    };
    deps.db.insert(schema.draftTurnCharges).values(interrupted).run();
    expectSpend(deps, 120_000);
    answer.mockImplementationOnce(async ({ charge }) => {
      charge(15_000);
      return { reply: 'A dragon it is.' };
    });

    const stop = startDraftCleanup(deps, 60_000);
    try {
      await vi.waitFor(() => expect(agentTexts(jobId)).toEqual(['Tell me more.', 'A dragon it is.']));
    } finally {
      stop();
    }
    expect(answer).toHaveBeenCalledTimes(2);
    expectSpend(deps, 135_000);
    const charges = deps.db.select().from(schema.draftTurnCharges).all();
    expect(charges).toHaveLength(3);
    expect(charges).toContainEqual(interrupted);
    expect(charges.map(({ costMicroUsd }) => costMicroUsd).sort((a, b) => a - b)).toEqual([15_000, 20_000, 100_000]);
  }, 120_000);
});

describe('ticketless draft long chat recovery', () => {
  it('answers the newest message after more than one page of allowance refusals', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: TODAY });
    const { deps, app, answer, start, say, agentTexts } = await setup();
    deps.config.defaultDailyAllowanceMicroUsd = DRAFT_TURN_MAX_MICRO_USD;
    answer.mockImplementation(async ({ charge }) => {
      charge(DRAFT_TURN_MAX_MICRO_USD);
      return { reply: 'Tell me more.' };
    });
    const { draftId, jobId } = await start();
    await vi.waitFor(() => expect(agentTexts(jobId)).toHaveLength(1));

    let lastSeq = 0;
    for (let attempt = 0; attempt < 105; attempt += 1) {
      // Refused turns persist both chat rows without spending another model turn.
      insertChatRow(deps.sqlite, {
        jobId,
        actor: 'creator',
        kind: 'text',
        text: `Attempt ${attempt}`,
        mirrorState: 'sent',
      });
      const refusal = insertChatRow(deps.sqlite, { jobId, actor: 'agent', kind: 'text', text: DRAFT_ALLOWANCE_TEXT });
      lastSeq = refusal.row!.seq;
    }

    vi.setSystemTime(TOMORROW);
    expect((await say(jobId, 'Let us continue after reset.')).status).toBe(201);
    await vi.waitFor(() =>
      expect(listSince(deps.sqlite, jobId, lastSeq)).toMatchObject([
        { actor: 'creator', text: 'Let us continue after reset.' },
        { actor: 'agent', text: 'Tell me more.' },
      ]),
    );
    expect(answer).toHaveBeenCalledTimes(2);
    expect(answer.mock.calls[1]![0].turns.at(-1)).toEqual({ who: 'creator', text: 'Let us continue after reset.' });
    expect(await (await app.request(`/api/v1/game-drafts/${draftId}`, { headers })).json()).toMatchObject({
      thinking: false,
    });
    expectSpend(deps, DRAFT_TURN_MAX_MICRO_USD);
  }, 120_000);
});

describe('ticketless draft abandonment and spending caps', () => {
  it('uses the measured cost even when a running draft is abandoned before its model returns', async () => {
    const { deps, app, answer, start } = await setup();
    const held = Promise.withResolvers<void>();
    answer.mockImplementation(async ({ charge }) => {
      await held.promise;
      charge(12_000);
      return { reply: 'Tell me more.' };
    });
    const { draftId, jobId } = await start();
    try {
      await vi.waitFor(() => expect(answer).toHaveBeenCalledTimes(1));
      const response = await app.request(`/api/v1/game-drafts/${draftId}/abandon`, { method: 'POST', headers });
      expect(response.status).toBe(204);
      expectSpend(deps, DRAFT_TURN_MAX_MICRO_USD);
    } finally {
      held.resolve();
    }
    await vi.waitFor(() => expectSpend(deps, 12_000));
    expect(gameDrafts.get(deps.db, draftId)).toBeNull();
    expect(listSince(deps.sqlite, jobId, 0)).toEqual([]);
  }, 120_000);

  it('checks the platform and energy caps again before later turns', async () => {
    const { deps, answer, start, say, agentTexts } = await setup();
    answer.mockImplementation(async ({ charge }) => {
      charge(20_000);
      return { reply: 'Tell me more.' };
    });
    const { jobId } = await start();
    await vi.waitFor(() => expect(agentTexts(jobId)).toHaveLength(1));
    deps.db
      .insert(schema.budgetSettings)
      .values({
        id: 'instance',
        resetZone: deps.config.resetZoneDefault,
        unitLabel: 'energy',
        microUsdPerUnit: 100_000,
        platformCapMicroUsd: 100_000,
        slotsNewGame: 1,
        slotsEdit: 3,
        hardCapMultiplier: 1,
      })
      .run();
    await say(jobId, 'Platform check.');
    await vi.waitFor(() => expect(agentTexts(jobId)).toEqual(['Tell me more.', DRAFT_ALLOWANCE_TEXT]));
    expect(answer).toHaveBeenCalledTimes(1);
    deps.db.update(schema.budgetSettings).set({ platformCapMicroUsd: 5_000_000 }).run();
    writeLimits(deps.db, { day: null, week: 100_000, month: null, voice: null, images: null }, new Date());
    await say(jobId, 'Energy check.');
    await vi.waitFor(() => expect(agentTexts(jobId)).toHaveLength(3));
    expect(agentTexts(jobId)[2]).toBe(DRAFT_ALLOWANCE_TEXT);
    expect(answer).toHaveBeenCalledTimes(1);
    expectSpend(deps, 20_000);
  }, 120_000);
});
