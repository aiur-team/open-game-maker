// The edit turnaround stage clock (#3311): what `gm qa edit-turnaround` makes of the API's stage events.

export type TurnaroundEvent = { stage: string; at: string; verdict?: 'approved' | 'needs_work' | 'kill' };
export type TurnaroundTicket = { repo: string; ticket: number; events: TurnaroundEvent[] };

export const STAGES = [
  'asked',
  'ticketed',
  'dispatched',
  'first_commit',
  'live_ready',
  'card_visible',
  'verdict',
  'next_live_ready',
  'merged',
  'cdn_verified',
  'promoted',
] as const;
export type Stage = (typeof STAGES)[number];

const MINUTE = 60_000;
// The latency budget of the staging/prod split plan (docs/plans/2026-12-17-staging-prod-split, research branch).
export const BUDGETS = [
  { name: 'first preview', limitMs: 5 * MINUTE },
  { name: 'each round', limitMs: 3 * MINUTE },
  { name: 'approval to prod', limitMs: 8 * MINUTE },
] as const;

type Sample = { id: string; ms: number };
export type GapRow = { stage: Stage; n: number; p50: number | null; p90: number | null; worst: Sample | null };
export type BudgetRow = {
  name: (typeof BUDGETS)[number]['name'];
  limitMs: number;
  n: number;
  p50: number | null;
  p90: number | null;
  over: Sample[];
  waiting: number;
  // Spans still open past their budget at report time: a stalled edit is the slowest one, not a clean one.
  overdue: Sample[];
};
export type TicketClock = { id: string; stages: Partial<Record<Stage, string>> };
export type TurnaroundReport = { tickets: TicketClock[]; gaps: GapRow[]; budgets: BudgetRow[] };

const time = (at: string) => Date.parse(at);

/** Nearest-rank percentile of an ascending list. */
function percentile(sorted: number[], p: number): number | null {
  return sorted.length ? sorted[Math.max(0, Math.ceil(p * sorted.length) - 1)]! : null;
}

function first(events: TurnaroundEvent[], stage: string, after = -Infinity): TurnaroundEvent | undefined {
  return events.find((event) => event.stage === stage && time(event.at) > after);
}

// The first time each stage was reached; next_live_ready is the first live generation after the first verdict.
export function ticketClock(ticket: TurnaroundTicket): TicketClock {
  const events = [...ticket.events].sort((a, b) => time(a.at) - time(b.at));
  const stages: TicketClock['stages'] = {};
  for (const stage of STAGES) {
    const event =
      stage === 'next_live_ready'
        ? stages.verdict && first(events, 'live_ready', time(stages.verdict))
        : first(events, stage);
    if (event) stages[stage] = event.at;
  }
  return { id: `${ticket.repo}#${ticket.ticket}`, stages };
}

function summary(samples: Sample[]) {
  const sorted = samples.map((sample) => sample.ms).sort((a, b) => a - b);
  const worst = samples.reduce<Sample | null>((max, sample) => (!max || sample.ms > max.ms ? sample : max), null);
  return { n: samples.length, p50: percentile(sorted, 0.5), p90: percentile(sorted, 0.9), worst };
}

export function turnaroundReport(tickets: TurnaroundTicket[], now = Date.now()): TurnaroundReport {
  const clocks = tickets.map(ticketClock);
  // Each stage is timed from the latest earlier stage the ticket reached, so a stage with no producer yet (or a
  // round with no live preview) does not empty the rows after it.
  const gaps = STAGES.slice(1).map((stage, index): GapRow => {
    const samples: Sample[] = [];
    for (const clock of clocks) {
      const at = clock.stages[stage];
      if (!at) continue;
      // A next preview answers its verdict; the first live_ready may be that same generation.
      const previous = (stage === 'next_live_ready' ? (['verdict'] as const) : STAGES.slice(0, index + 1))
        .map((earlier) => clock.stages[earlier])
        .filter((value): value is string => value !== undefined && time(value) <= time(at))
        .map(time);
      if (previous.length) samples.push({ id: clock.id, ms: time(at) - Math.max(...previous) });
    }
    return { stage, ...summary(samples) };
  });

  const spans: Record<BudgetRow['name'], { samples: Sample[]; open: Sample[] }> = {
    'first preview': { samples: [], open: [] },
    'each round': { samples: [], open: [] },
    'approval to prod': { samples: [], open: [] },
  };
  const span = (name: BudgetRow['name'], id: string, from: string | undefined, to: string | undefined) => {
    if (!from) return;
    if (to) spans[name].samples.push({ id, ms: time(to) - time(from) });
    else spans[name].open.push({ id, ms: now - time(from) });
  };
  tickets.forEach((ticket, index) => {
    const clock = clocks[index]!;
    const events = [...ticket.events].sort((a, b) => time(a.at) - time(b.at));
    span('first preview', clock.id, clock.stages.asked, clock.stages.live_ready);
    // A kill ends the edit, so only a change request opens a round.
    for (const verdict of events.filter((event) => event.stage === 'verdict' && event.verdict === 'needs_work'))
      span('each round', clock.id, verdict.at, first(events, 'live_ready', time(verdict.at))?.at);
    const approved = events.find((event) => event.stage === 'verdict' && event.verdict === 'approved');
    span('approval to prod', clock.id, approved?.at, clock.stages.promoted);
  });
  const budgets = BUDGETS.map(({ name, limitMs }): BudgetRow => {
    const { samples, open } = spans[name];
    const { n, p50, p90 } = summary(samples);
    const late = (list: Sample[]) => list.filter((sample) => sample.ms > limitMs).sort((a, b) => b.ms - a.ms);
    return { name, limitMs, n, p50, p90, over: late(samples), waiting: open.length, overdue: late(open) };
  });
  return { tickets: clocks, gaps, budgets };
}

export function duration(ms: number | null): string {
  if (ms === null) return '-';
  const seconds = Math.round(ms / 1000);
  if (seconds < 60) return `${seconds}s`;
  const pad = (value: number) => String(value).padStart(2, '0');
  if (seconds < 3600) return `${Math.floor(seconds / 60)}m${pad(seconds % 60)}s`;
  const minutes = Math.round(seconds / 60);
  if (minutes < 48 * 60) return `${Math.floor(minutes / 60)}h${pad(minutes % 60)}m`;
  const hours = Math.round(minutes / 60);
  return `${Math.floor(hours / 24)}d${pad(hours % 24)}h`;
}

function table(rows: string[][]): string[] {
  const widths = rows[0]!.map((_, column) => Math.max(...rows.map((row) => row[column]!.length)));
  return rows.map((row) =>
    row
      .map((cell, column) => cell.padEnd(widths[column]!))
      .join('  ')
      .trimEnd(),
  );
}

export function formatTurnaround(report: TurnaroundReport): string[] {
  const worst = (sample: Sample | null) => (sample ? `${sample.id} ${duration(sample.ms)}` : '-');
  return [
    ...table([
      ['stage', 'n', 'p50', 'p90', 'worst'],
      ...report.gaps.map((row) => [row.stage, String(row.n), duration(row.p50), duration(row.p90), worst(row.worst)]),
    ]),
    '',
    ...table([
      ['budget', 'limit', 'n', 'p50', 'p90', 'over', 'waiting', 'overdue', 'worst'],
      ...report.budgets.map((row) => [
        row.name,
        duration(row.limitMs),
        String(row.n),
        duration(row.p50),
        duration(row.p90),
        String(row.over.length),
        String(row.waiting),
        String(row.overdue.length),
        worst(row.over[0] ?? null),
      ]),
    ]),
    ...report.budgets.flatMap((row) => [
      ...row.over.map(
        (sample) => `OVER BUDGET ${row.name} ${sample.id} ${duration(sample.ms)} > ${duration(row.limitMs)}`,
      ),
      ...row.overdue.map(
        (sample) => `OVERDUE ${row.name} ${sample.id} open ${duration(sample.ms)} > ${duration(row.limitMs)}`,
      ),
    ]),
  ];
}

/** One ticket's clock: each stage it reached, with its time and the time since its first stage (normally the ask). */
export function formatTicketClock(clock: TicketClock): string[] {
  const reached = STAGES.filter((stage) => clock.stages[stage]);
  const from = Math.min(...reached.map((stage) => time(clock.stages[stage]!)));
  return [
    clock.id,
    ...table(reached.map((stage) => [stage, clock.stages[stage]!, `+${duration(time(clock.stages[stage]!) - from)}`])),
  ];
}
