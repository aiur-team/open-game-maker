import { cue } from '../../lib/sound';

import type { EditorIntent } from './transactions';

/** Editor action sounds (#1732). Each plays public/art/sfx/editor-<action>.mp3, staged by tools/town.sh. */
export type EditorSfx = 'drop' | 'pickup' | 'delete' | 'setting' | 'confirm' | 'undo';

const VOLUME = 0.5;

export function editorSfx(action: EditorSfx): void {
  cue(`editor-${action}`, VOLUME);
}

/** The sound for a creator's edit: placing beats moving beats removing beats a plain value change. */
export function intentSfx(intent: Pick<EditorIntent, 'commands'>): EditorSfx | undefined {
  const invoked = new Set(intent.commands.flatMap((command) => (command.op === 'invoke' ? [command.command] : [])));
  if (invoked.has('entity.create')) return 'drop';
  if (invoked.has('entity.transform')) return 'pickup';
  if (invoked.has('entity.delete')) return 'delete';
  if (intent.commands.some((command) => command.op === 'set' || command.op === 'reset')) return 'setting';
  return undefined;
}
