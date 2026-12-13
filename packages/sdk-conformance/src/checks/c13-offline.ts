import type { Check } from '../types.js';
import { fail, message, pass, unchecked, withSession } from './util.js';

export const c13Offline: Check = {
  id: 'C13',
  name: 'boots-without-multiplayer',
  async run(ctx) {
    const manifest = ctx.game.manifest;
    if (!manifest.portable?.targets.some((profile) => profile !== 'web'))
      return unchecked('no handheld target declared');
    const capabilities = manifest.capabilities.filter(
      (capability) => capability !== 'multiplayer' && capability !== 'rooms',
    );
    try {
      return await withSession(ctx, { capabilities }, async (session) => {
        const before = (await session.text()).tick;
        await session.advanceTime(500);
        const after = (await session.text()).tick;
        return after > before
          ? pass('the simulation advanced without multiplayer')
          : fail(`simulation stayed at tick ${before}`);
      });
    } catch (error) {
      return fail(`without multiplayer: ${message(error)}`);
    }
  },
};
