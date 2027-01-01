import type { ControlDecl, DesignDoc, EditorCommand, Patch } from '@ogm/contracts';
import { apply, validateCommands } from '@ogm/design-log';

import { HttpError } from '../app/errors.js';

/** Refuses commands that the game's controls don't take. `after` is the design with all of them done (`validateCommands`). */
export function checkCommands(
  controls: readonly ControlDecl[],
  doc: DesignDoc,
  commands: readonly EditorCommand[],
  after?: DesignDoc,
): void {
  const checked = validateCommands(controls, doc, commands, after);
  if (!checked.ok) throw new HttpError(422, 'invalid_transaction', undefined, checked.errors);
}

/** The same with the patches of a transaction: what its resets go back to is in them. */
export function checkTransaction(
  controls: readonly ControlDecl[],
  doc: DesignDoc,
  { commands, patches }: { commands: readonly EditorCommand[]; patches: readonly Patch[] },
): void {
  let after: DesignDoc | undefined;
  try {
    after = commands.some(({ op }) => op === 'reset') ? apply(doc, patches) : undefined;
  } catch {
    throw new HttpError(422, 'invalid_transaction');
  }
  checkCommands(controls, doc, commands, after);
}
