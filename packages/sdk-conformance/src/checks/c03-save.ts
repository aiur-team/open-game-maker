import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { firstDifference, formatSave } from '../json.js';
import type { Check, CheckContext } from '../types.js';
import { fail, message, pass, playAndSave, restartsToRestore, unchecked, withSession } from './util.js';

/** An imported game must accept its own save on a fresh start. Its bytes are its own, so no state is compared. */
async function restartRoundTrip(ctx: CheckContext) {
  const written = await playAndSave(ctx, 1000);
  if (!written) return fail('no save.write after one second of play and a pause');
  let next;
  try {
    next = await playAndSave(ctx, 200, written);
  } catch (error) {
    return fail(`the game did not accept its own save: ${message(error)}`);
  }
  if (!next) return fail('no save.write after the game accepted its own save');
  if (next.saveSchemaVersion !== written.saveSchemaVersion)
    return fail(`save v${written.saveSchemaVersion} became v${next.saveSchemaVersion} after a restart`);
  const path = join(ctx.outDir, 'save.json');
  await writeFile(path, `${formatSave(written)}\n`);
  const same = formatSave(next) === formatSave(written);
  return pass(
    `a fresh start accepted save v${written.saveSchemaVersion} without an error and then wrote ${same ? 'the same save' : 'another save; what it holds is not checked here'}`,
    [path],
  );
}

/**
 * A4 §10.3 (3): the save the game writes on pause restores to the same state. The save is kept as
 * `save.json` in the out dir, so this run can be the next run's `--previous` (C4).
 */
export const c03Save: Check = {
  id: 'C3',
  name: 'save-round-trip',
  async run(ctx) {
    if (!ctx.game.manifest.saves) return unchecked('manifest.saves is false');
    if (restartsToRestore(ctx)) return restartRoundTrip(ctx);
    return withSession(ctx, {}, async (session) => {
      await session.advanceTime(1000);
      await session.pause();
      const save = (await session.saves()).at(-1);
      if (!save) return fail('no save.write after one second of play and a pause');
      const written = { saveSchemaVersion: save.saveSchemaVersion, data: save.data };
      await session.resume();
      await session.advanceTime(500);
      try {
        await session.restore(written);
      } catch (error) {
        return fail(`restore rejected the game's own save: ${message(error)}`);
      }
      const diff = firstDifference((await session.text()).state, written.data);
      if (diff !== null) return fail(`restored state differs from the save at ${diff}`);
      const path = join(ctx.outDir, 'save.json');
      await writeFile(path, `${formatSave(written)}\n`);
      return pass(`save v${written.saveSchemaVersion} restored byte-equal`, [path]);
    });
  },
};
