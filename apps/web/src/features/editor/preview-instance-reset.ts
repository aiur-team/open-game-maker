import type { DesignDoc, EditorCommand, Patch } from '@ogm/contracts/browser';
import { apply } from '@ogm/design-log/browser';

import type { InstanceResetRequest } from './api';
import { createIntent, InvalidEditorIntentError, type EditorIntent } from './transactions';

type ResetInput = Omit<InstanceResetRequest, 'baseRev' | 'leaseToken' | 'sessionId'>;

/** Reset preview membership locally; the preview snapshot is its immutable shipped baseline. */
export function previewInstanceReset(
  doc: DesignDoc,
  baseline: DesignDoc,
  propertyBaseline: DesignDoc,
  input: ResetInput,
  history: readonly EditorIntent[],
  buildId: string,
): EditorIntent {
  const ids = new Set<string>();
  const structural: Patch[] = [];
  const inverse: Patch[] = [];
  const commands: EditorCommand[] = [];
  for (const group of input.groups) {
    const expected = new Set(
      [...new Set([...Object.keys(doc.entities), ...Object.keys(baseline.entities)])].filter((id) => {
        const current = doc.entities[id];
        const original = baseline.entities[id];
        if (
          current &&
          original &&
          current.prefab !== original.prefab &&
          (current.prefab === group.prefab || original.prefab === group.prefab)
        )
          throw new InvalidEditorIntentError('Instance membership changed. Review it and try again.');
        return !!current !== !!original && (current ?? original)?.prefab === group.prefab;
      }),
    );
    if (
      new Set(group.entityIds).size !== group.entityIds.length ||
      expected.size !== group.entityIds.length ||
      group.entityIds.some((id) => !expected.has(id) || ids.has(id))
    )
      throw new InvalidEditorIntentError('Instance membership changed. Review it and try again.');
    for (const id of group.entityIds) {
      ids.add(id);
      const current = doc.entities[id];
      const original = baseline.entities[id];
      commands.push({ op: 'invoke', command: 'entity.reset', args: { entityId: id } });
      if (current && !original) {
        structural.push({ op: 'remove', path: ['entities', id] });
        inverse.unshift({ op: 'add', path: ['entities', id], value: current });
      } else if (!current && original) {
        const previous = [...history]
          .reverse()
          .flatMap((intent) => intent.inverse)
          .find(
            (patch) =>
              patch.path.length === 2 &&
              patch.path[0] === 'entities' &&
              patch.path[1] === id &&
              (patch.op === 'add' || patch.op === 'replace'),
          );
        structural.push({ op: 'add', path: ['entities', id], value: previous?.value ?? original });
        inverse.unshift({ op: 'remove', path: ['entities', id] });
      }
    }
  }
  if (ids.size > 200) throw new InvalidEditorIntentError('Too many instances to revert at once.');
  const interim = apply(doc, structural);
  const resets = input.resets.flatMap((reset) => {
    if (reset.targets === 'global') return [reset];
    const remaining = reset.targets.filter((id) => !ids.has(id) || !!interim.entities[id]);
    return remaining.length ? [{ ...reset, targets: remaining }] : [];
  });
  const baseValues: Record<string, unknown> = {};
  for (const reset of resets) {
    for (const target of reset.targets === 'global' ? ['global'] : reset.targets) {
      const key = `${reset.control}@${target}`;
      if (Object.hasOwn(baseValues, key)) throw new InvalidEditorIntentError('Duplicate control reset.');
      baseValues[key] =
        target === 'global'
          ? propertyBaseline.globals[reset.control]
          : propertyBaseline.entities[target]?.props[reset.control];
    }
  }
  const values = createIntent(interim, resets, 'Reverted tuning', { baseValues });
  return {
    label: 'Reverted instances',
    commands: [...commands, ...values.commands],
    inverseCommands: [],
    patches: [...structural, ...values.patches],
    inverse: [...values.inverse, ...inverse],
    doc: values.doc,
    strictBefore: doc,
    strictBuildId: buildId,
  };
}
