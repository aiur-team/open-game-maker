import { firstDifference } from '../json.js';
import type { Check } from '../types.js';
import { fail, pass, withSession } from './util.js';

function simulationTick(state: unknown): number | undefined {
  if (!state || typeof state !== 'object' || !('tick' in state)) return undefined;
  const tick = state.tick;
  return typeof tick === 'number' && Number.isFinite(tick) ? tick : undefined;
}

/** A4 §10.3 (6): `lifecycle.pause` halts the simulation within one frame and `resume` restarts it. */
export const c06Pause: Check = {
  id: 'C6',
  name: 'pause-halts',
  async run(ctx) {
    return withSession(ctx, {}, async (session) => {
      const external = session.manifest.capabilities.includes('external-game');
      if (!external && ctx.game.manifest.capabilities.includes('external-game'))
        return fail('runtime manifest must declare the external-game capability from the source descriptor');
      if (external && !session.manifest.capabilities.includes('external-state-probe'))
        return fail('external game must provide a simulation state probe for the pause check');
      if (external) {
        const initialTick = simulationTick((await session.text()).state);
        await session.advanceTime(100);
        await session.idle(200);
        const playingTick = simulationTick((await session.text()).state);
        if (initialTick === undefined || playingTick === undefined)
          return fail('external simulation probe must expose a finite numeric tick');
        if (playingTick <= initialTick)
          return fail('external pause check is inconclusive: simulation tick did not advance before pause');
      } else await session.advanceTime(100);
      await session.pause();
      const paused = await session.text();
      const pausedSimulationTick = external ? simulationTick(paused.state) : undefined;
      if (external && pausedSimulationTick === undefined)
        return fail('external simulation probe must expose a finite numeric tick');
      await session.advanceTime(100);
      await session.idle(200);
      const later = await session.text();
      if (later.tick !== paused.tick) return fail(`tick moved ${paused.tick} → ${later.tick} while paused`);
      const diff = firstDifference(later.state, paused.state);
      if (diff !== null) return fail(`state changed at ${diff} while paused`);
      await session.resume();
      await session.advanceTime(100);
      if (external) await session.idle(200);
      const resumed = await session.text();
      const resumedSimulationTick = external ? simulationTick(resumed.state) : undefined;
      if (external && (resumedSimulationTick === undefined || resumedSimulationTick <= pausedSimulationTick!))
        return fail(
          'external pause check is inconclusive: simulation tick did not advance; verify an active simulation',
        );
      if (resumed.tick <= paused.tick) return fail(`tick stayed at ${paused.tick} after resume`);
      return pass(
        external
          ? `external simulation froze while paused and advanced after resume (SDK tick ${paused.tick} → ${resumed.tick})`
          : `tick frozen at ${paused.tick} through 100 ms of steps and 2 frames; resumed to ${resumed.tick}`,
      );
    });
  },
};
