import type { HookDriver } from './hooks.js';
import { toFrame, type InputScript } from './inputs.js';

const STEP_MS = 1000 / 60;
/** Ticks sampled per page round trip: a minute of play in ten calls. */
const BATCH_TICKS = 600;

export type ProbeValue = number | string | boolean;
export type ProbeRow = Record<string, ProbeValue>;

/**
 * Steps the game one fixed tick at a time for `seconds` and records `probes()` after every tick (hit-stop, attack
 * phase, i-frames, attack tokens: whatever the game reports). Inputs land on their tick, as `replayInputs` would.
 * Rows carry `tick` (the trace's own count, from 1) and `t` (seconds) ahead of the game's probes.
 */
export async function traceProbes(h: HookDriver, seconds: number, inputs: InputScript = []): Promise<ProbeRow[]> {
  const ticks = Math.max(1, Math.round((seconds * 1000) / STEP_MS));
  const frames = inputs.map(toFrame).sort((a, b) => a.tick - b.tick);
  const rows: ProbeRow[] = [];
  for (let start = 0; start < ticks; start += BATCH_TICKS) {
    const count = Math.min(BATCH_TICKS, ticks - start);
    const batch = frames.filter((frame) => frame.tick >= start && frame.tick < start + count);
    const sampled = await h.game.evaluate(
      async ({ start, count, batch, step }) => {
        type Gm = {
          advanceTime(ms: number): unknown;
          inject(frame: unknown): void;
          probes?(): Record<string, unknown>;
          renderGameToText?(): { state?: unknown };
        };
        const gm = (window as unknown as { __gm: Gm }).__gm;
        const out: Record<string, unknown>[] = [];
        let next = 0;
        for (let tick = start; tick < start + count; tick += 1) {
          while (batch[next] && batch[next]!.tick <= tick) gm.inject(batch[next++]);
          await gm.advanceTime(step);
          const source = typeof gm.probes === 'function' ? gm.probes() : gm.renderGameToText?.().state;
          const row: Record<string, unknown> = {};
          if (source && typeof source === 'object')
            for (const [key, value] of Object.entries(source))
              if (['number', 'string', 'boolean'].includes(typeof value)) row[key] = value;
          out.push(row);
        }
        return out;
      },
      { start, count, batch, step: STEP_MS },
    );
    for (const [i, sample] of sampled.entries()) {
      const tick = start + i + 1;
      const { tick: gameTick, ...rest } = sample as ProbeRow;
      const { t: gameT, ...probes } = rest;
      rows.push({
        tick,
        t: round(tick * (STEP_MS / 1000)),
        ...(gameTick === undefined ? {} : { gameTick }),
        ...(gameT === undefined ? {} : { gameT }),
        ...probes,
      });
    }
  }
  return rows;
}

const round = (value: number) => Math.round(value * 1000) / 1000;

/** Every key any row has, `tick` and `t` first, in first-seen order. */
export function probeColumns(rows: ProbeRow[]): string[] {
  const keys = new Set<string>(['tick', 't']);
  for (const row of rows) for (const key of Object.keys(row)) keys.add(key);
  return [...keys];
}

/** RFC 4180 CSV of the trace, one row per tick, blank where a tick lacks a probe. */
export function probeCsv(rows: ProbeRow[]): string {
  const columns = probeColumns(rows);
  const cell = (value: ProbeValue | undefined) => {
    if (value === undefined) return '';
    const text = String(value);
    return /[",\n\r]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
  };
  return `${[columns.map((c) => cell(c)).join(','), ...rows.map((row) => columns.map((c) => cell(row[c])).join(','))].join('\n')}\n`;
}

/** The probes worth plotting: numeric (booleans as 0/1) in at least one row, `tick` and `t` excluded. */
export function numericProbes(rows: ProbeRow[], only?: string[]): string[] {
  return probeColumns(rows).filter(
    (key) =>
      key !== 'tick' &&
      key !== 't' &&
      (!only || only.includes(key)) &&
      rows.some((row) => typeof row[key] === 'number' || typeof row[key] === 'boolean'),
  );
}

const numeric = (value: ProbeValue | undefined): number | undefined =>
  typeof value === 'number' ? value : typeof value === 'boolean' ? Number(value) : undefined;

const escapeXml = (text: string) =>
  text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');

/** One small panel per numeric probe over time (seconds), each scaled to its own min and max. */
export function probePlotSvg(rows: ProbeRow[], keys = numericProbes(rows)): string {
  const width = 800;
  const panel = 80;
  const pad = 4;
  const height = Math.max(1, keys.length) * panel;
  const last = Number(rows.at(-1)?.t ?? 0) || 1;
  const parts = keys.map((key, index) => {
    const values = rows.map((row) => numeric(row[key]));
    const known = values.filter((value): value is number => value !== undefined);
    const min = Math.min(...known);
    const max = Math.max(...known);
    const span = max - min || 1;
    const top = index * panel;
    const points = rows
      .map((row, i) => {
        const value = values[i];
        if (value === undefined) return '';
        const x = (Number(row.t) / last) * (width - 2 * pad) + pad;
        const y = top + panel - pad - ((value - min) / span) * (panel - 24);
        return `${x.toFixed(1)},${y.toFixed(1)}`;
      })
      .filter(Boolean)
      .join(' ');
    return [
      `<rect x="0" y="${top}" width="${width}" height="${panel}" fill="${index % 2 ? '#f4f4f4' : '#fff'}"/>`,
      `<text x="${pad}" y="${top + 14}" font-family="sans-serif" font-size="12">${escapeXml(key)} ${min}..${max}</text>`,
      `<polyline fill="none" stroke="#2a6fdb" stroke-width="1.5" points="${points}"/>`,
    ].join('');
  });
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">${parts.join('')}</svg>\n`;
}

export type PacingProbes = { deaths: string; attempts: string; rewards: string };
export const PACING_PROBES: PacingProbes = { deaths: 'deaths', attempts: 'attempt', rewards: 'rewards' };

export type PacingSummary = {
  seconds: number;
  deaths: number | null;
  attempts: number | null;
  deathsPerAttempt: number | null;
  rewards: number | null;
  /** Seconds between consecutive rewards (the first gap is from the start). */
  rewardGaps: number[];
  meanRewardGap: number | null;
  longestRewardGap: number | null;
  /** Probe names the game does not report, so those numbers are null. */
  missing: string[];
};

/** Times (seconds) at which a counter probe went up, each step counted once per unit. */
function increments(rows: ProbeRow[], key: string): number[] | null {
  if (!rows.some((row) => typeof row[key] === 'number')) return null;
  const times: number[] = [];
  let previous: number | undefined;
  for (const row of rows) {
    const value = row[key];
    if (typeof value !== 'number') continue;
    if (previous !== undefined && value > previous)
      for (let n = 0; n < value - previous; n += 1) times.push(Number(row.t));
    previous = value;
  }
  return times;
}

/**
 * Pacing from a probe trace: deaths per attempt and the time between rewards, read from counter probes
 * (`deaths`, `attempt`, `rewards` by default). A trace with no `attempt` counter is one attempt.
 */
export function pacingSummary(rows: ProbeRow[], names: PacingProbes = PACING_PROBES): PacingSummary {
  const seconds = Number(rows.at(-1)?.t ?? 0);
  const deaths = increments(rows, names.deaths);
  const attempts = increments(rows, names.attempts);
  const rewards = increments(rows, names.rewards);
  const attemptCount = attempts === null ? null : attempts.length + 1;
  const gaps = (rewards ?? []).map((t, i, all) => round(t - (i === 0 ? 0 : all[i - 1]!)));
  return {
    seconds,
    deaths: deaths?.length ?? null,
    attempts: attemptCount,
    deathsPerAttempt: deaths === null ? null : round(deaths.length / (attemptCount ?? 1)),
    rewards: rewards?.length ?? null,
    rewardGaps: gaps,
    meanRewardGap: gaps.length ? round(gaps.reduce((a, b) => a + b, 0) / gaps.length) : null,
    longestRewardGap: gaps.length ? Math.max(...gaps) : null,
    missing: Object.values(names).filter((key, i) => [deaths, attempts, rewards][i] === null),
  };
}

export type FeelSample = { ms: number; probes: ProbeRow };
export type FeelSummary = {
  /** Hit-stop windows in game ticks, from the `hitStop` probe being above zero. */
  hitStops: number[];
  /** Milliseconds from each input to the first change of a probe that was still before it (ticks and time excluded). */
  inputLatencyMs: number[];
  medianInputLatencyMs: number | null;
  maxInputLatencyMs: number | null;
  /** Inputs after which no probe changed before the next input. */
  unanswered: number;
};

const IGNORED = new Set(['tick', 't', 'gameTick', 'gameT', 'paused']);
const changedKeys = (a: ProbeRow, b: ProbeRow) =>
  [...new Set([...Object.keys(a), ...Object.keys(b)])].filter((key) => !IGNORED.has(key) && a[key] !== b[key]);

/**
 * Feel from real-time samples of `probes()` and the times inputs were sent (same clock): hit-stop windows measured
 * in game ticks, and input latency as the time to the first probe change the input caused.
 */
export function feelSummary(samples: FeelSample[], inputsMs: number[]): FeelSummary {
  const hitStops: number[] = [];
  let runStart: number | undefined;
  let runEnd = 0;
  for (const { probes } of samples) {
    const active = (numeric(probes.hitStop) ?? 0) > 0;
    const tick = numeric(probes.tick) ?? 0;
    if (active) {
      runStart ??= tick;
      runEnd = tick;
    } else if (runStart !== undefined) {
      hitStops.push(runEnd - runStart + 1);
      runStart = undefined;
    }
  }
  if (runStart !== undefined) hitStops.push(runEnd - runStart + 1);

  const latencies: number[] = [];
  let unanswered = 0;
  const sorted = [...inputsMs].sort((a, b) => a - b);
  for (const [i, at] of sorted.entries()) {
    const until = sorted[i + 1] ?? Number.POSITIVE_INFINITY;
    let index = samples.length - 1;
    while (index >= 0 && samples[index]!.ms > at) index -= 1;
    const before = samples[index]?.probes ?? {};
    /* Probes already moving before the press (a timer, a drifting enemy) say nothing about the input. */
    const moving = new Set(index > 0 ? changedKeys(samples[index - 1]!.probes, before) : []);
    const after = samples.find(
      (sample) =>
        sample.ms > at && sample.ms <= until && changedKeys(before, sample.probes).some((key) => !moving.has(key)),
    );
    if (after) latencies.push(round(after.ms - at));
    else unanswered += 1;
  }
  const ordered = [...latencies].sort((a, b) => a - b);
  return {
    hitStops,
    inputLatencyMs: latencies,
    medianInputLatencyMs: ordered.length ? ordered[Math.floor((ordered.length - 1) / 2)]! : null,
    maxInputLatencyMs: ordered.length ? ordered.at(-1)! : null,
    unanswered,
  };
}

/**
 * Throws when the build did not start the requested scenario. The SDK publishes the scenario it started as
 * `window.__gmScenario` (null for none); a page without it (an older SDK, a hand-written page) cannot be checked,
 * so the caller reports that as unchecked (false).
 */
export async function checkScenario(h: HookDriver, scenario: string | undefined): Promise<boolean> {
  if (scenario === undefined) return true;
  const started = await h.game.evaluate(() => (window as unknown as { __gmScenario?: string | null }).__gmScenario);
  if (started === undefined) return false;
  if (started !== scenario)
    throw new Error(`scenario "${scenario}" is not declared by this build (it started ${started ?? 'none'})`);
  return true;
}
