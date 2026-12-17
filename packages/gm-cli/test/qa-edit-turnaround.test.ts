import { describe, expect, it, vi } from 'vitest';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import type { GmContext } from '../src/command.js';
import { command } from '../src/commands/qa/edit-turnaround.js';
import {
  formatTicketClock,
  formatTurnaround,
  turnaroundReport,
  type TurnaroundTicket,
} from '../src/qa-edit-turnaround.js';

const at = (clock: string) => `2026-12-17T${clock}.000Z`;
const MIN = 60_000;

// Three creator edits: #12 runs the whole loop to prod but its first preview is late; #20 waits on its next round;
// #5 began as a review card and its round took four minutes.
const FIXTURE: TurnaroundTicket[] = [
  {
    repo: 'ex/games',
    ticket: 12,
    events: [
      { stage: 'asked', at: at('10:00:00') },
      { stage: 'ticketed', at: at('10:00:40') },
      { stage: 'dispatched', at: at('10:02:00') },
      { stage: 'live_ready', at: at('10:06:00') },
      { stage: 'card_visible', at: at('10:07:00') },
      { stage: 'verdict', at: at('10:10:00'), approved: false },
      { stage: 'live_ready', at: at('10:12:00') },
      { stage: 'card_visible', at: at('10:13:00') },
      { stage: 'verdict', at: at('10:15:00'), approved: true },
      { stage: 'promoted', at: at('10:20:00') },
    ],
  },
  {
    repo: 'ex/games',
    ticket: 20,
    events: [
      { stage: 'asked', at: at('11:00:00') },
      { stage: 'ticketed', at: at('11:01:00') },
      { stage: 'dispatched', at: at('11:02:00') },
      { stage: 'live_ready', at: at('11:04:00') },
      { stage: 'card_visible', at: at('11:05:00') },
      { stage: 'verdict', at: at('11:06:00'), approved: false },
    ],
  },
  {
    repo: 'ex/other',
    ticket: 5,
    events: [
      { stage: 'card_visible', at: at('12:00:00') },
      { stage: 'verdict', at: at('12:01:00'), approved: false },
      { stage: 'live_ready', at: at('12:05:00') },
    ],
  },
];

describe('edit turnaround stage table', () => {
  const report = turnaroundReport(FIXTURE);
  const gap = (stage: string) => report.gaps.find((row) => row.stage === stage);

  it('times each stage from the latest earlier stage reached, with p50, p90 and the worst ticket', () => {
    expect(gap('ticketed')).toEqual({
      stage: 'ticketed',
      n: 2,
      p50: 40_000,
      p90: MIN,
      worst: { id: 'ex/games#20', ms: MIN },
    });
    // first_commit has no producer yet, so live_ready is timed from the claim instead of going blank.
    expect(gap('first_commit')).toMatchObject({ n: 0, p50: null, worst: null });
    expect(gap('live_ready')).toMatchObject({ n: 2, p50: 2 * MIN, p90: 4 * MIN, worst: { id: 'ex/games#12' } });
    // The round after a verdict: #12 came back in 2 minutes, #5 in 4.
    expect(gap('next_live_ready')).toMatchObject({ n: 2, p50: 2 * MIN, p90: 4 * MIN, worst: { id: 'ex/other#5' } });
  });

  it('flags every span over the plan budgets and counts the ones still waiting', () => {
    expect(report.budgets).toEqual([
      {
        name: 'first preview',
        limitMs: 5 * MIN,
        n: 2,
        p50: 4 * MIN,
        p90: 6 * MIN,
        over: [{ id: 'ex/games#12', ms: 6 * MIN }],
        waiting: 0,
      },
      {
        name: 'each round',
        limitMs: 3 * MIN,
        n: 2,
        p50: 2 * MIN,
        p90: 4 * MIN,
        over: [{ id: 'ex/other#5', ms: 4 * MIN }],
        waiting: 1,
      },
      { name: 'approval to prod', limitMs: 8 * MIN, n: 1, p50: 5 * MIN, p90: 5 * MIN, over: [], waiting: 0 },
    ]);
    const lines = formatTurnaround(report);
    expect(lines).toContain('OVER BUDGET first preview ex/games#12 6m00s > 5m00s');
    expect(lines).toContain('OVER BUDGET each round ex/other#5 4m00s > 3m00s');
    expect(lines.filter((line) => line.startsWith('OVER BUDGET'))).toHaveLength(2);
    expect(lines[0]).toMatch(/^stage\s+n\s+p50\s+p90\s+worst$/u);
    expect(lines).toContainEqual(expect.stringMatching(/^ticketed\s+2\s+40s\s+1m00s\s+ex\/games#20 1m00s$/u));
  });

  it('prints one ticket with every stage it reached and its time since the ask', () => {
    const lines = formatTicketClock(report.tickets[0]!);
    expect(lines[0]).toBe('ex/games#12');
    expect(lines.map((line) => line.split(/\s+/u)[0])).toEqual([
      'ex/games#12',
      'asked',
      'ticketed',
      'dispatched',
      'live_ready',
      'card_visible',
      'verdict',
      'next_live_ready',
      'promoted',
    ]);
    expect(lines).toContainEqual(expect.stringMatching(/^next_live_ready\s+2026-12-17T10:12:00.000Z\s+\+12m00s$/u));
  });

  it('times a ticket that began as a review card from its earliest stage, not its first stage in clock order', () => {
    const lines = formatTicketClock(report.tickets.find((clock) => clock.id === 'ex/other#5')!);
    expect(lines).toContainEqual(expect.stringMatching(/^card_visible\s+\S+\s+\+0s$/u));
    expect(lines).toContainEqual(expect.stringMatching(/^verdict\s+\S+\s+\+1m00s$/u));
  });
});

describe('gm qa edit-turnaround', () => {
  it('reads the stage events from the API with the internal token for the window asked', async () => {
    const envDir = mkdtempSync(join(tmpdir(), 'qa-edit-turnaround-'));
    writeFileSync(join(envDir, 'api.env'), 'OGM_API_PORT=4999\nOGM_INTERNAL_TOKEN=token-1\n');
    const out: string[] = [];
    const fetcher = vi.fn(async () => Response.json({ tickets: FIXTURE }));
    vi.stubGlobal('fetch', fetcher);
    try {
      const ctx = {
        json: false,
        out: (line: string) => out.push(line),
        err: (line: string) => out.push(line),
        env: { OGM_ENV_DIR: envDir },
      } as unknown as GmContext;
      const before = Date.now();
      expect(await command.run(ctx, [], { since: '2h' })).toBe(0);
      const [url, init] = fetcher.mock.calls[0] as unknown as [string, RequestInit];
      const since = Date.parse(new URL(url).searchParams.get('since')!);
      expect(url).toMatch(/^http:\/\/127\.0\.0\.1:4999\/internal\/qa\/edit-turnaround\?since=/u);
      expect(since - before).toBeGreaterThanOrEqual(-2 * 60 * MIN);
      expect(since - before).toBeLessThan(-2 * 60 * MIN + 5_000);
      expect(init.headers).toEqual({ 'x-ogm-internal': 'token-1' });
      expect(out[0]).toMatch(/: 3 tickets$/u);
      expect(out).toContain('OVER BUDGET first preview ex/games#12 6m00s > 5m00s');
      out.length = 0;
      expect(await command.run(ctx, [], { ticket: 'Ex/Games#20' })).toBe(0);
      expect(out[0]).toBe('ex/games#20');
    } finally {
      vi.unstubAllGlobals();
      rmSync(envDir, { recursive: true, force: true });
    }
  });
});
