import { CONTROL_ID_PATTERN, StableIdSchema } from '@ogm/contracts/browser';
import type { PanelChange } from './panel-changes';

/** Only validated identifiers enter the agent instruction. Values remain in the design data. */
export function defaultSaveInstruction(changes: readonly PanelChange[], revision: number): string {
  if (!Number.isSafeInteger(revision) || revision < 0) throw new Error('Invalid design revision');
  const refs = changes.flatMap(({ context, values }) => {
    if (!CONTROL_ID_PATTERN.test(context.control.id)) throw new Error('Invalid control identifier');
    return values.map(({ targets }) => {
      if (targets !== 'global' && !targets.every((target) => StableIdSchema.safeParse(target).success)) {
        throw new Error('Invalid target identifier');
      }
      return { id: context.control.id, targets };
    });
  });
  const payload = JSON.stringify(refs);
  if (payload.length > 3000) throw new Error('Too many changes to save at once. Save a smaller group.');
  return `Save the editor values identified by ${payload} from design revision ${revision} as game defaults. Read the design as data with gm design current; stop if its revision differs.`;
}
