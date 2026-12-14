import type { ActionFrame } from '@ogm/contracts';

import { parseReplay, replayFingerprint, type ReplayRecord } from './replay.js';

const TICK_MS = 1000 / 60;

export type ReplayRunnerHooks = {
  setSeed(seed: number, state?: { seed: number; state: number }): Promise<void>;
  restore(state: unknown, tick?: number): Promise<void>;
  renderAt(ms: number): Promise<void>;
  inject(frame: ActionFrame): Promise<void>;
  text(): Promise<{ tick: number; state: unknown } | null>;
};

export type ReplayRunnerResult = {
  matched: number;
  checked: number;
  mismatch?: { tick: number; expected: string; actual: string };
};

/** Inject inputs and advance the same absolute-tick loop for verification and editor seeking. */
export async function replayInputsThrough(
  inputs: ReplayRecord['inputs'],
  startTick: number,
  targetTick: number,
  hooks: Pick<ReplayRunnerHooks, 'renderAt' | 'inject'>,
): Promise<void> {
  let tick = startTick;
  const ordered = inputs
    .filter((entry) => entry.tick > startTick && entry.tick <= targetTick)
    .sort((a, b) => a.tick - b.tick);
  let index = 0;
  while (index < ordered.length) {
    const inputTick = ordered[index]!.tick;
    if (inputTick > tick + 1) {
      await hooks.renderAt((inputTick - 1) * TICK_MS);
    }
    while (index < ordered.length && ordered[index]!.tick === inputTick) {
      await hooks.inject(ordered[index]!.frame);
      index += 1;
    }
    await hooks.renderAt(inputTick * TICK_MS);
    tick = inputTick;
  }
  if (targetTick > tick) await hooks.renderAt(targetTick * TICK_MS);
}

/** Replay from the first keyframe and compare every later keyframe fingerprint. */
export async function replaySession(record: ReplayRecord, hooks: ReplayRunnerHooks): Promise<ReplayRunnerResult> {
  const replay = parseReplay(record);
  if (!replay.meta.replayable) throw new Error('replay is marked non-replayable');
  const [first, ...rest] = replay.keyframes;
  if (!first) throw new Error('replay has no state keyframes');
  await hooks.restore(first.state, first.tick);
  await hooks.setSeed(replay.meta.seed, first.rngState);
  const initialActual = replayFingerprint((await hooks.text())?.state);
  if (initialActual !== first.fingerprint)
    return {
      matched: 0,
      checked: 1,
      mismatch: { tick: first.tick, expected: first.fingerprint, actual: initialActual },
    };
  let matched = 1;
  let tick = first.tick;

  for (const keyframe of rest) {
    await replayInputsThrough(replay.inputs, tick, keyframe.tick, hooks);
    tick = keyframe.tick;
    const actual = replayFingerprint((await hooks.text())?.state);
    if (actual !== keyframe.fingerprint)
      return {
        matched,
        checked: matched + 1,
        mismatch: { tick: keyframe.tick, expected: keyframe.fingerprint, actual },
      };
    matched += 1;
  }
  const lastInputTick = replay.inputs.reduce((latest, entry) => Math.max(latest, entry.tick), tick);
  await replayInputsThrough(replay.inputs, tick, lastInputTick, hooks);
  return { matched, checked: matched };
}
