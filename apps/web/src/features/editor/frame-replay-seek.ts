import { parseReplay, replayInputsThrough, type GameFrame, type ReplayRecord } from '@gm/host';

/** Moves a running game to `targetTick` of a replay of the same build: its nearest keyframe, then the inputs since. */
export async function seekFrameReplay(
  frame: { request?: GameFrame['request'] },
  build: { gameId: string; buildId: string },
  replay: ReplayRecord,
  targetTick: number,
): Promise<void> {
  if (!frame.request) throw new Error('game frame does not support replay');
  const record = parseReplay(replay);
  if (!record.meta.replayable) throw new Error('replay is marked non-replayable');
  if (record.meta.game !== build.gameId || record.meta.buildId !== build.buildId)
    throw new Error('replay belongs to a different game build');
  const keyframe =
    [...record.keyframes].reverse().find((entry) => entry.tick <= targetTick && entry.rngState !== undefined) ??
    record.keyframes[0];
  if (!keyframe) throw new Error('replay has no keyframe before this tick');
  await frame.request('test.restore', {
    save: { saveSchemaVersion: 1, data: keyframe.state },
    tick: keyframe.tick,
  });
  await frame.request('test.setSeed', {
    seed: record.meta.seed,
    ...(keyframe.rngState ? { state: keyframe.rngState } : {}),
  });
  await replayInputsThrough(record.inputs, keyframe.tick, targetTick, {
    renderAt: async (ms) => void (await frame.request!('test.renderAt', { ms })),
    inject: async (action) => void (await frame.request!('test.inject', action)),
  });
}
