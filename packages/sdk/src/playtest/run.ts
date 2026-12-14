/**
 * Playtest run driver: seeded headless runs of a game's bot through the game's own `advance(dt, frames)` (the same
 * call the host makes each tick), a per-run report, and an on/off comparison report (a policy against its baseline).
 */

/** The run state a report reads, taken from the game's HUD or play state. */
export interface PlaytestSnapshot {
  /** The hero's health; the tick it drops to 0 or below is the death the report names. */
  hp: number;
  floor: number;
  kills: number;
  coins: number;
  /** Potions used so far this run. */
  potions: number;
  /** Set once the run is over. */
  result?: 'won' | 'lost' | null;
}

/** A mounted game with its bot driving the hero. */
export interface PlaytestSubject {
  /** The game's own tick; the driver passes no host input frames, so the bot plays. */
  advance(dt: number, frames: []): void;
  snapshot(): PlaytestSnapshot;
  /** What hurt the hero, asked on the tick it dies. */
  deathCause?(): string;
  /** Extra numbers for the report (the bot's blocks, spins, reaction time), read when the run ends. */
  stats?(): Record<string, number>;
}

export interface PlaytestRunOptions {
  seed: number;
  /** Which side of a comparison this run is on, e.g. "on" or "off". */
  label: string;
  /** Seconds a tick. Default 1/60. */
  dt?: number;
  /** The run ends as a timeout after this many seconds. Default 900. */
  maxSeconds?: number;
  /** End the run as soon as the hero reaches this floor (a quick smoke run). */
  stopAtFloor?: number;
  /** Ticks between checks for the end of the run. Default 30. */
  checkEvery?: number;
}

export interface RunReport {
  seed: number;
  label: string;
  result: 'won' | 'lost' | 'timeout';
  floor: number;
  kills: number;
  coins: number;
  seconds: number;
  deathCause: string | null;
  potions: number;
  stats: Record<string, number>;
}

/** Plays one seeded run: `start(seed)` mounts the game with its bot, then the driver ticks it until it ends. */
export async function playRun(
  start: (seed: number) => PlaytestSubject | Promise<PlaytestSubject>,
  options: PlaytestRunOptions,
): Promise<RunReport> {
  const dt = options.dt ?? 1 / 60;
  const maxTicks = Math.round((options.maxSeconds ?? 900) / dt);
  const checkEvery = options.checkEvery ?? 30;
  const stopAtFloor = options.stopAtFloor ?? Infinity;
  const game = await start(options.seed);
  let snapshot = game.snapshot();
  let hp = snapshot.hp;
  let deathCause: string | null = null;
  let ticks = 0;
  while (ticks < maxTicks) {
    game.advance(dt, []);
    ticks += 1;
    snapshot = game.snapshot();
    if (snapshot.hp <= 0 && hp > 0) deathCause = game.deathCause?.() ?? 'unknown';
    hp = snapshot.hp;
    if (ticks % checkEvery === 0 && (snapshot.result || snapshot.floor >= stopAtFloor)) break;
  }
  return {
    seed: options.seed,
    label: options.label,
    result: snapshot.result ?? 'timeout',
    floor: snapshot.floor,
    kills: snapshot.kills,
    coins: snapshot.coins,
    seconds: Math.round(ticks * dt),
    deathCause,
    potions: snapshot.potions,
    stats: game.stats?.() ?? {},
  };
}

export interface RunSummary {
  runs: number;
  wins: number;
  deaths: number;
  timeouts: number;
  meanFloor: number;
  meanSeconds: number;
  meanKills: number;
  meanCoins: number;
  potions: number;
  /** How many runs each cause ended. */
  deathCauses: Record<string, number>;
}

const mean = (reports: readonly RunReport[], read: (report: RunReport) => number) =>
  reports.length ? reports.reduce((sum, report) => sum + read(report), 0) / reports.length : 0;

export function summarizeRuns(reports: readonly RunReport[]): RunSummary {
  const deathCauses: Record<string, number> = {};
  for (const report of reports)
    if (report.deathCause) deathCauses[report.deathCause] = (deathCauses[report.deathCause] ?? 0) + 1;
  return {
    runs: reports.length,
    wins: reports.filter((report) => report.result === 'won').length,
    deaths: reports.filter((report) => report.result === 'lost').length,
    timeouts: reports.filter((report) => report.result === 'timeout').length,
    meanFloor: mean(reports, (report) => report.floor),
    meanSeconds: mean(reports, (report) => report.seconds),
    meanKills: mean(reports, (report) => report.kills),
    meanCoins: mean(reports, (report) => report.coins),
    potions: reports.reduce((sum, report) => sum + report.potions, 0),
    deathCauses,
  };
}

export interface RunComparison {
  on: RunSummary;
  off: RunSummary;
  /** `on` minus `off` for each mean. */
  delta: { meanFloor: number; meanSeconds: number; meanKills: number; meanCoins: number };
}

/** Compares runs labelled `on` against runs labelled `off` (the baseline). */
export function compareRuns(reports: readonly RunReport[], on = 'on', off = 'off'): RunComparison {
  const a = summarizeRuns(reports.filter((report) => report.label === on));
  const b = summarizeRuns(reports.filter((report) => report.label === off));
  return {
    on: a,
    off: b,
    delta: {
      meanFloor: a.meanFloor - b.meanFloor,
      meanSeconds: a.meanSeconds - b.meanSeconds,
      meanKills: a.meanKills - b.meanKills,
      meanCoins: a.meanCoins - b.meanCoins,
    },
  };
}

const fixed = (value: number) => (Number.isInteger(value) ? String(value) : value.toFixed(1));
const signed = (value: number) => (value > 0 ? `+${fixed(value)}` : fixed(value));

/** The comparison as a Markdown table, for a playtest note or a PR. */
export function formatComparison(comparison: RunComparison, labels: readonly [string, string] = ['on', 'off']): string {
  const { on, off, delta } = comparison;
  const causes = (summary: RunSummary) =>
    Object.entries(summary.deathCauses)
      .sort(([a, x], [b, y]) => y - x || a.localeCompare(b))
      .map(([cause, count]) => `${cause} ${count}`)
      .join(', ') || '-';
  const rows: [string, string, string, string][] = [
    ['runs', fixed(on.runs), fixed(off.runs), ''],
    [
      'won / lost / timeout',
      `${on.wins} / ${on.deaths} / ${on.timeouts}`,
      `${off.wins} / ${off.deaths} / ${off.timeouts}`,
      '',
    ],
    ['mean floor', fixed(on.meanFloor), fixed(off.meanFloor), signed(delta.meanFloor)],
    ['mean seconds', fixed(on.meanSeconds), fixed(off.meanSeconds), signed(delta.meanSeconds)],
    ['mean kills', fixed(on.meanKills), fixed(off.meanKills), signed(delta.meanKills)],
    ['mean coins', fixed(on.meanCoins), fixed(off.meanCoins), signed(delta.meanCoins)],
    ['potions used', fixed(on.potions), fixed(off.potions), ''],
    ['deaths by', causes(on), causes(off), ''],
  ];
  return [
    `| | ${labels[0]} | ${labels[1]} | change |`,
    '|---|---|---|---|',
    ...rows.map((row) => `| ${row.join(' | ')} |`),
  ].join('\n');
}
