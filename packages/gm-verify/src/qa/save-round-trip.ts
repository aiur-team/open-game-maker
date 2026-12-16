import type { Frame, Page } from 'playwright';

import { gameFrame } from '../browser.js';

export type SaveRoundTrip = {
  ok: boolean;
  /** Paths (`a.b[2]`) whose value changed across the reload, first 20. */
  differences: string[];
  /** Why the round trip could not be judged (no serialize(), a truncated state). */
  error?: string;
};

/** Paths where `a` and `b` differ, depth first, at most `limit`. */
export function diffPaths(a: unknown, b: unknown, path = '', out: string[] = [], limit = 20): string[] {
  if (out.length >= limit) return out;
  if (Object.is(a, b)) return out;
  const object = (value: unknown) => typeof value === 'object' && value !== null;
  if (!object(a) || !object(b) || Array.isArray(a) !== Array.isArray(b)) {
    out.push(path || '(root)');
    return out;
  }
  const left = a as Record<string, unknown>;
  const right = b as Record<string, unknown>;
  for (const key of [...new Set([...Object.keys(left), ...Object.keys(right)])]) {
    const next = Array.isArray(a) ? `${path}[${key}]` : path ? `${path}.${key}` : key;
    diffPaths(left[key], right[key], next, out, limit);
    if (out.length >= limit) break;
  }
  return out;
}

async function serialized(frame: Frame | Page): Promise<{ state?: unknown; error?: string }> {
  return frame.evaluate(() => {
    const gm = (
      window as unknown as {
        __gm?: { renderGameToText?(): { state?: unknown; stateUnavailable?: boolean; truncated?: boolean } };
      }
    ).__gm;
    if (typeof gm?.renderGameToText !== 'function') return { error: 'the game exposes no renderGameToText()' };
    const text = gm.renderGameToText();
    if (text.truncated) return { error: 'the serialized state is over 64 KiB (truncated)' };
    if (text.stateUnavailable || text.state === undefined) return { error: 'the game exposes no serialized state' };
    return { state: text.state };
  });
}

/**
 * The save round trip of a signed-in app play page: the game's `serialize()` state (as `renderGameToText().state`),
 * a normal page reload, the state again once the game is ready, and the paths that differ. A game whose save
 * survives the reload reads back the same state.
 */
export async function saveRoundTrip(
  page: Page,
  game: Frame,
  appOrigin: string,
  timeoutMs: number,
): Promise<SaveRoundTrip> {
  const before = await serialized(game);
  if (before.error) return { ok: false, differences: [], error: before.error };
  await page.reload({ waitUntil: 'domcontentloaded' });
  const reloaded = await gameFrame(page, appOrigin, timeoutMs);
  await reloaded.waitForFunction(
    () => {
      const w = window as unknown as { __gm?: { ready?: boolean }; __ready?: boolean };
      return w.__gm?.ready === true || w.__ready === true;
    },
    null,
    { timeout: timeoutMs, polling: 100 },
  );
  const after = await serialized(reloaded);
  if (after.error) return { ok: false, differences: [], error: after.error };
  const differences = diffPaths(before.state, after.state);
  return { ok: differences.length === 0, differences };
}
