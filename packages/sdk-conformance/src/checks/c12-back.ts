import { backScreens } from '@ogm/contracts/game';

import type { Check } from '../types.js';
import { fail, message, pass, unchecked, withSession } from './util.js';

/** #2180: every screen but the title and live play asks for the host Back. */
export const c12Back: Check = {
  id: 'C12',
  name: 'back-on-screens',
  async run(ctx) {
    /* `host:` steps press the shell's own controls, which this bare frame does not draw; the play check walks those. */
    const screens = backScreens(ctx.game.manifest).filter((screen) => !screen.tap.some((s) => s.startsWith('host:')));
    if (!screens.length) return unchecked('the manifest names no screen this frame can reach');
    const missing: string[] = [];
    for (const screen of screens) {
      await withSession(ctx, { capabilities: ['host.back'] }, async (session) => {
        try {
          for (const step of screen.tap) await session.tap(step);
          if (!(await session.backShown())) missing.push(`"${screen.id}" has no Back`);
        } catch (error) {
          missing.push(`"${screen.id}" was not reached: ${message(error).split('\n')[0]}`);
        }
        return pass('');
      });
    }
    const where = `game ${ctx.game.manifest.title ?? ctx.game.dir}, build test`;
    return missing.length ? fail(`${missing.join('; ')} (${where})`) : pass(`Back on ${screens.length} screen(s)`);
  },
};
