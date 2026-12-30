import { describe, expect, it } from 'vitest';
import { parseBuildOrder } from '../../../vendor/aiur-build-order/src/index.js';
import { duration, taskFacts, taskNeighbours, taskPercent, taskStatus } from './task-overview';
import type { WorkflowStage } from './WorkflowProgress';

const stage = (id: string, status: WorkflowStage['status']): WorkflowStage => ({
  id,
  lane: 'request',
  needs: [],
  kind: 'work',
  status,
  round: 1,
});
const gate = (needs: string, status: WorkflowStage['status']): WorkflowStage => ({
  ...stage(`${needs}_review`, status),
  needs: [needs],
  kind: 'gate',
});
const detail = { status: 'working', phase: 'implementation', running: true };
const plan = { progress_percent: null };

describe('task facts', () => {
  // The three states of the card Kevin approved on 2026-12-23 (WorkflowProgress.dc.html), word for word.
  it('says the step, how long the task has run and what is left, as the approved card does', () => {
    const before = [stage('mock', 'completed'), gate('mock', 'completed'), stage('prototype', 'completed')];
    const facts = (status: string, stages: WorkflowStage[], more: Partial<Parameters<typeof taskFacts>[0]>) =>
      taskFacts({ detail: { ...detail, status, running: status === 'working' }, stages, ...more });
    expect(
      facts('working', [...before, stage('implementation', 'running'), stage('verification', 'pending')], {
        worker: { percent: 55, elapsedSeconds: 8_040 },
        etaSeconds: 7_200,
      }),
    ).toEqual(['Build', 'Running 2 h 14 min', 'About 2 h left']);
    expect(
      facts(
        'waiting_on_creator',
        [...before, stage('implementation', 'completed'), gate('implementation', 'waiting')],
        { worker: { percent: 80, elapsedSeconds: 9_600 }, etaSeconds: 7_200 },
      ),
    ).toEqual(['Build done', 'Running 2 h 40 min']);
    expect(
      taskFacts({
        detail: { ...detail, status: 'done' },
        timeline: ['10:55', '12:36', '14:00'].map((at) => ({ at: `2026-12-22T${at}:00Z` })),
        stages: [...before, stage('verification', 'completed')],
      }),
    ).toEqual(['Check passed', 'Took 3 h 5 min']);
  });

  it('counts from the start time when the worker sends no elapsed time', () => {
    const now = Date.parse('2026-12-22T02:35:00Z');
    expect(taskFacts({ detail, worker: { percent: null, startedAt: '2026-12-22T02:00:00Z' } }, now)).toContain(
      'Running 35 min',
    );
  });

  it('gives no running time to a task whose agent has stopped', () => {
    const stopped = { ...detail, status: 'error', running: false };
    expect(taskFacts({ detail: stopped, worker: { percent: 60, elapsedSeconds: 7_800 } })).toEqual(['Build']);
  });

  it('takes the step from the stages, and from the phase only without them', () => {
    expect(taskFacts({ detail, stages: [stage('mock', 'returned'), stage('implementation', 'pending')] })).toEqual([
      'Mock',
    ]);
    expect(taskFacts({ detail, stages: [stage('mock', 'completed'), stage('implementation', 'pending')] })).toEqual([
      'Mock done',
    ]);
    expect(taskFacts({ detail })).toEqual(['Build']);
    // Finished work is at no step, whatever phase its last run left behind.
    expect(taskFacts({ detail: { ...detail, status: 'done' } })).toEqual([]);
  });

  // #2954: the runner's own remaining time, gone when the runner no longer gives one.
  it('says how long is left while the runner reports it and the work goes on', () => {
    const building = [stage('implementation', 'running')];
    const facts = (etaSeconds?: number | null, stages: WorkflowStage[] = building, status = 'working') =>
      taskFacts({ detail: { status, phase: null, running: false }, stages, etaSeconds });
    expect(facts(7_200)).toEqual(['Build', 'About 2 h left']);
    expect(facts(185)).toEqual(['Build', 'About 4 min left']);
    for (const missing of [undefined, null, -1, Number.NaN]) expect(facts(missing)).toEqual(['Build']);
    // A review waits on the creator, not on the clock, and finished work has nothing left.
    expect(facts(7_200, [stage('mock', 'completed'), gate('mock', 'waiting'), ...building])).toEqual(['Build']);
    expect(facts(7_200, [stage('implementation', 'completed')])).toEqual(['Build done']);
    expect(facts(7_200, building, 'done')).toEqual([]);
    expect(facts(7_200, building, 'closed')).toEqual([]);
  });

  it.each([
    [20, '1 min'],
    [3_600, '1 h'],
    [7_800, '2 h 10 min'],
    [86_400, '1 d'],
    [97_200, '1 d 3 h'],
  ])('writes %i seconds as %s', (seconds, text) => expect(duration(seconds)).toBe(text));

  it('gives an unknown state its own words, never a blank', () => {
    expect(taskStatus('waiting_on_creator')).toEqual({ tone: 'you', label: 'In review' });
    expect(taskStatus('new_state')).toEqual({ tone: 'wait', label: 'New state' });
    // The API sends this rather than guess when it reads a task and not its labels (#3661).
    expect(taskStatus('unknown').label).toBe('Status unknown');
  });
});

// Kevin 2026-12-22: one progress bar. It must agree with the bar on the row that opened the task.
describe('task percent', () => {
  const stages = [stage('mock', 'completed'), stage('implementation', 'running')];

  it('takes the list row’s number: what the agent reported, then the plan’s, else 0', () => {
    const item = { ...plan, progress_percent: 30 };
    expect(taskPercent({ detail, worker: { percent: 55 }, stages, item })).toBe(55);
    expect(taskPercent({ detail, worker: { percent: null }, stages, item })).toBe(30);
    expect(taskPercent({ detail, worker: { percent: null }, stages })).toBe(0);
    // An old list is no error: the row is there, its agent has just not reported yet.
    expect(taskPercent({ detail, worker: { percent: null }, reads: 'failed' })).toBe(0);
  });

  it('counts the finished stages of a task without a row', () => {
    expect(taskPercent({ detail, stages, item: { ...plan, progress_percent: 30 } })).toBe(50);
    expect(taskPercent({ detail, item: { ...plan, progress_percent: 30 } })).toBe(30);
  });

  // Kevin 2026-12-22: "always show progress bars and percent. N/A if an error occurred".
  it('is unknown only after an error, and shows nothing while it loads', () => {
    expect(taskPercent({ detail, reads: 'failed' })).toBeNull();
    expect(taskPercent({ detail: { ...detail, status: 'unknown' } })).toBeNull();
    expect(taskPercent({ detail, stages, reads: 'loading' })).toBeUndefined();
    expect(taskPercent({ detail, worker: { percent: 55 }, reads: 'failed' })).toBe(55);
  });

  it('claims no percent for a task that was closed without proof of its work', () => {
    const closed = { ...detail, status: 'closed' };
    expect(taskStatus(closed.status)).toEqual({ tone: 'wait', label: 'Closed' });
    expect(taskPercent({ detail: closed, worker: { percent: 80 }, stages })).toBeNull();
  });

  it('is full when done and empty before the work starts', () => {
    expect(taskPercent({ detail: { ...detail, status: 'done' }, worker: { percent: 80 } })).toBe(100);
    expect(taskPercent({ detail: { ...detail, status: 'queued' } })).toBe(0);
    expect(taskPercent({ detail: { ...detail, status: 'parked' } })).toBe(0);
  });
});

describe('task neighbours', () => {
  const order = (state: string, blocker: string) => {
    const parsed = parseBuildOrder({
      contract: 'aiur.build_order',
      contract_version: 1,
      build_order_id: 'roads',
      title: 'Roads',
      generated_at: '2026-12-01T00:00:00Z',
      sources: { pack: { status: 'known' }, tracker: { status: 'known' }, progress: { status: 'unknown' } },
      progress: { status: 'unknown' },
      epics: [],
      features: [],
      lanes: [],
      gates: [],
      waves: [{ index: 1, tickets: ['camp', 'road', 'stall'] }],
      critical_path: { status: 'unknown' },
      tickets: [
        { id: 'camp', number: 9, title: 'Roadside camp', status: blocker },
        { id: 'road', number: 41, title: 'Forest road', status: 'running' },
        { id: 'stall', number: 44, title: 'Merchant stall', status: 'queued' },
      ],
      edges: [
        { kind: 'depends_on', from: 'road', to: 'camp', state },
        { kind: 'depends_on', from: 'stall', to: 'road', state: 'blocking' },
      ],
    });
    if (!parsed.ok) throw new Error(parsed.error.message);
    return parsed.document;
  };
  const read = (document: ReturnType<typeof order>, done?: boolean) => {
    const { waitsOn, unblocks } = taskNeighbours(document, document.byId.get('road'), done);
    return [waitsOn.map(({ title }) => title), unblocks.map(({ title }) => title)];
  };

  // Kevin 2026-12-22: "If the 'waits on' ticket is already done, we could remove that completely. I like the 'unblocks.'"
  it.each([
    ['blocking', 'running', ['Roadside camp']],
    ['cleared', 'done', []],
    // The edge and the task's own state are separate reads; either one saying it is over is enough.
    ['blocking', 'done', []],
    ['cleared', 'running', []],
  ])('with an edge that is %s and a blocker that is %s, waits on %j', (state, blocker, waitsOn) => {
    expect(read(order(state, blocker))).toEqual([waitsOn, ['Merchant stall']]);
  });

  it('waits on nothing once the task itself is done', () => {
    expect(read(order('blocking', 'running'), true)).toEqual([[], ['Merchant stall']]);
  });

  it('has none without a plan', () => {
    expect(taskNeighbours(undefined, undefined)).toEqual({ waitsOn: [], unblocks: [] });
  });
});
