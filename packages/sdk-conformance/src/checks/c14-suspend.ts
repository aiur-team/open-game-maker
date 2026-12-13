import type { Check } from '../types.js';
import { fail, message, pass, unchecked, withSession } from './util.js';

export const c14Suspend: Check = {
  id: 'C14',
  name: 'suspend-flush',
  async run(ctx) {
    const manifest = ctx.game.manifest;
    if (!manifest.portable?.targets.some((profile) => profile !== 'web'))
      return unchecked('no handheld target declared');
    if (!manifest.saves) return unchecked('manifest.saves is false');
    return withSession(ctx, {}, async (session) => {
      await session.advanceTime(1000);
      try {
        const { elapsedMs, save } = await session.suspend();
        if (elapsedMs > 250) return fail(`suspend took ${Math.ceil(elapsedMs)} ms (limit 250 ms)`);
        if (!save) return fail('suspend acknowledged before a new save.write');
        return pass(`save v${save.saveSchemaVersion} flushed and acknowledged in ${Math.ceil(elapsedMs)} ms`);
      } catch (error) {
        return fail(`suspend did not acknowledge within 250 ms: ${message(error)}`);
      }
    });
  },
};
