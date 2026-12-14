import type { EditorCommand, WorkingSet } from '@ogm/contracts';

// Undo must restore override presence, even when an override equals the shipped value.
export function inverseCommandsForControls(
  commands: readonly EditorCommand[],
  prior: WorkingSet,
): EditorCommand[] | undefined {
  if (!commands.length || commands.some((command) => command.op === 'invoke')) return undefined;
  const values = new Map(Object.entries(prior.entries).map(([key, entry]) => [key, entry.value]));
  const inverse: EditorCommand[] = [];
  for (const command of commands) {
    if (command.op === 'invoke') return undefined;
    for (const target of command.targets === 'global' ? ['global'] : command.targets) {
      const key = `${command.control}@${target}`;
      const targets = target === 'global' ? 'global' : [target];
      inverse.unshift(
        values.has(key)
          ? { op: 'set', control: command.control, targets, value: values.get(key) }
          : { op: 'reset', control: command.control, targets },
      );
      if (command.op === 'set') values.set(key, command.value);
      else values.delete(key);
    }
  }
  return inverse;
}
