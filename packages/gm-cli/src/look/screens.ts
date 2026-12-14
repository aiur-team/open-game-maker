import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { join, resolve } from 'node:path';

/**
 * The game's review decisions: `review/decisions.json` in the game folder records, per screen, the render the creator
 * approved (`{"screens": {"select": {"target": "review/mock-matrix/select.png", ...}}}`; other fields are free notes).
 * Every screen named there needs a sheet, its current still beside that target, before `gm look check` passes.
 */
export const DECISIONS = join('review', 'decisions.json');
export const SCREEN = /^[a-z0-9][a-z0-9-]{0,63}$/;
/** Screens the OGM host draws for every game (gm-ui-hud): no game decides how they look. */
const HOST_SCREENS = new Set(['pause', 'paused', 'settings', 'save', 'saves', 'bug-report', 'leave']);

export type Screen = {
  name: string;
  target?: string;
  source?: string;
  scenario?: string;
  /** Game time `gm design parity` runs after the first frame before its still, e.g. to finish a countdown. */
  settleMs?: number;
  pending?: boolean;
  phase?: 'mock' | 'prototype' | 'build' | 'polish';
  provisional?: { owner: string; until: string };
};

export function targetPath(game: string, target: string): string {
  const path = resolve(game, target);
  return existsSync(path) ? realpathSync(path) : path;
}

export function retiredTargets(game: string): string[] {
  const file = join(game, DECISIONS);
  if (!existsSync(file)) return [];
  const parsed = JSON.parse(readFileSync(file, 'utf8')) as { retired_targets?: unknown };
  const targets = parsed.retired_targets ?? [];
  if (!Array.isArray(targets) || targets.some((target) => typeof target !== 'string' || !target.trim()))
    throw new Error(`${DECISIONS}: retired_targets must be an array of non-empty paths`);
  return targets.map((target: string) => targetPath(game, target));
}

/** The screens with an approved target, sorted; [] when the game has no decisions file yet. */
export function reviewScreens(game: string): Screen[] {
  const file = join(game, DECISIONS);
  if (!existsSync(file)) return [];
  const parsed = JSON.parse(readFileSync(file, 'utf8')) as {
    screens?: Record<
      string,
      {
        target?: unknown;
        source?: unknown;
        scenario?: unknown;
        host?: unknown;
        settleMs?: unknown;
        phase?: unknown;
        provisional?: unknown;
      }
    >;
  };
  const retired = retiredTargets(game);
  const screens = Object.entries(parsed.screens ?? {}).map(([name, entry]) => {
    if (!SCREEN.test(name)) throw new Error(`${DECISIONS}: screen "${name}" must be lowercase letters, digits and -`);
    if (HOST_SCREENS.has(name) || entry.host !== undefined)
      throw new Error(
        `${DECISIONS}: screen "${name}" is host-owned, never a game look target; remove it (gm-ui-hud; host menu design: core #2155)`,
      );
    if (entry.phase !== undefined && !['mock', 'prototype', 'build', 'polish'].includes(String(entry.phase)))
      throw new Error(`${DECISIONS}: screen "${name}" has an invalid approval phase`);
    let provisional: Screen['provisional'];
    if (entry.provisional !== undefined) {
      const value = entry.provisional;
      if (
        !value ||
        typeof value !== 'object' ||
        typeof (value as { owner?: unknown }).owner !== 'string' ||
        (value as { owner: string }).owner.trim() === '' ||
        typeof (value as { until?: unknown }).until !== 'string' ||
        !['mock', 'prototype', 'build', 'polish'].includes((value as { until: string }).until)
      )
        throw new Error(
          `${DECISIONS}: screen "${name}" provisional scope needs a non-empty owner and valid until rung`,
        );
      provisional = { owner: (value as { owner: string }).owner, until: (value as { until: string }).until };
    }
    if (
      entry.settleMs !== undefined &&
      (!Number.isInteger(entry.settleMs) || (entry.settleMs as number) < 0 || (entry.settleMs as number) > 60_000)
    )
      throw new Error(`${DECISIONS}: screen "${name}" settleMs must be a whole number of milliseconds up to 60000`);
    const target = typeof entry?.target === 'string' && entry.target !== '' ? entry.target : undefined;
    for (const key of ['source', 'scenario'] as const)
      if (entry[key] !== undefined && (typeof entry[key] !== 'string' || !entry[key].trim()))
        throw new Error(`${DECISIONS}: screen "${name}" has an invalid ${key}`);
    if (target && retired.includes(targetPath(game, target)))
      throw new Error(`${DECISIONS}: screen "${name}" references retired target "${target}"`);
    if (!target && !provisional && entry.target !== null)
      throw new Error(`${DECISIONS}: screen "${name}" has no target render or provisional scope`);
    return {
      name,
      ...(target ? { target } : {}),
      ...(typeof entry.source === 'string' ? { source: entry.source } : {}),
      ...(typeof entry.scenario === 'string' ? { scenario: entry.scenario } : {}),
      ...(typeof entry.settleMs === 'number' ? { settleMs: entry.settleMs } : {}),
      ...(entry.target === null ? { pending: true } : {}),
      ...(entry.phase ? { phase: entry.phase as Screen['phase'] } : {}),
      ...(provisional ? { provisional } : {}),
    };
  });
  return screens.sort((a, b) => a.name.localeCompare(b.name));
}

/** Where a screen's sheet lives, relative to the game folder. */
export function sheetPath(screen: string): string {
  return join('look', `${screen}.sheet.png`);
}
