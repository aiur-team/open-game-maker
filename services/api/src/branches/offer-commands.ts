import type { EditorCommand, Patch } from '@ogm/contracts';

// Build switches reapply commands, so an offered merge must record its supported patches as commands too.
export function offerCommands(patches: readonly Patch[]): EditorCommand[] | null {
  const commands: EditorCommand[] = [];
  for (const patch of patches) {
    const [root, key, field, control] = patch.path;
    if (root === 'entities' && typeof key === 'string' && patch.path.length === 2 && patch.op === 'remove') {
      commands.push({ op: 'invoke', command: 'entity.delete', args: { entityId: key } });
      continue;
    }
    if (patch.op === 'remove') return null;
    if (root === 'globals' && typeof key === 'string' && !key.includes('@') && patch.path.length === 2) {
      commands.push({ op: 'set', control: key, targets: 'global', value: patch.value });
      continue;
    }
    if (
      root === 'entities' &&
      typeof key === 'string' &&
      field === 'props' &&
      typeof control === 'string' &&
      !control.includes('@') &&
      patch.path.length === 4
    ) {
      commands.push({ op: 'set', control, targets: [key], value: patch.value });
      continue;
    }
    return null;
  }
  return commands;
}
