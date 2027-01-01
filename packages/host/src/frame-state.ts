import type { HostBridge } from './bridge.js';

export type GameStateSample = { tick: number; state: unknown; rngState?: { seed: number; state: number } };

/** The game's state now; none once `typed`, as a name may be in it. */
export async function readGameState(bridge: HostBridge, typed: () => boolean): Promise<GameStateSample | undefined> {
  if (typed()) return undefined;
  try {
    const value = await bridge.request('test.renderGameToText', {});
    if (typed()) return undefined;
    if (typeof value !== 'object' || value === null || !('tick' in value) || !('state' in value)) return undefined;
    return typeof value.tick === 'number' ? (value as GameStateSample) : undefined;
  } catch {
    // Older games without test hooks remain playable; the resulting replay has no usable state keyframe.
    return undefined;
  }
}
