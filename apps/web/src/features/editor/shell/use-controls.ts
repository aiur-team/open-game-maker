import type { ComponentProps } from 'react';

import type { GlassDevPanelActions } from '../../../components/glass';
import type { ControlContext } from '../control-context';
import { panelChanges, type PanelChange } from '../panel-changes';
import { useEditorShell } from './context';

export type EditorControls = {
  /** The named controls with their current values, in the order named. */
  contexts: ControlContext[];
  /** Those that differ from the version players have, or from the build without one. */
  changedIds: ReadonlySet<string>;
  /** Every change of these controls, also of things that are not selected. Revert and Save as default take them all. */
  changed: readonly PanelChange[];
  /** The value of each in the version players have, or in the build without one. */
  shipped: ReadonlyMap<string, unknown>;
  /** Put one control back to its shipped default. */
  reset(id: string): void;
  /** Read-only, the last change is still saving, or the game's shipped defaults are not here to compare with. */
  disabled: boolean;
  error?: string;
  /** Revert and Save as default, for `GlassDevPanelActions`. */
  actions: ComponentProps<typeof GlassDevPanelActions>;
};

/** The game's declared controls named by `ids`: their values, what changed, and the two buttons under them. */
export function useEditorControls(ids: readonly string[]): EditorControls {
  const { controls, category, editor } = useEditorShell();
  const { session, defaults, baselineReady = true, onPanelSave } = editor;
  const { active, changed, activeChanged } = panelChanges({
    controls: ids.flatMap((id) => controls.find((control) => control.id === id) ?? []),
    doc: session.doc,
    shipped: defaults ?? session.doc,
    propertyBaseline: editor.propertyDefaults ?? defaults ?? session.doc,
    overrideKeys: editor.overrideKeys,
    liveKeys: editor.liveKeys,
    selectedIds: session.selection,
    selectedEntity: session.selection.map((id) => session.doc.entities[id]).find((entity) => entity !== undefined),
    liveValues: category && editor.panelState?.[category.id]?.values,
  });
  const disabled =
    session.readOnly ||
    !defaults ||
    !baselineReady ||
    session.saved === 'saving' ||
    session.saved === 'retrying' ||
    (!session.ephemeral && session.saved !== 'saved');
  const inactive = disabled || changed.length === 0;
  return {
    contexts: active.map(({ context }) => context),
    changedIds: new Set(activeChanged.map(({ context }) => context.control.id)),
    changed,
    shipped: new Map(
      active.map(({ context: { control, targets }, effectiveBaseValues = {} }) => {
        const key = `${control.id}@${targets === 'global' ? 'global' : targets[0]}`;
        return [control.id, effectiveBaseValues[key] ?? control.default];
      }),
    ),
    reset: (id) => editor.onPanelRevert?.(activeChanged.filter(({ context }) => context.control.id === id)),
    disabled,
    error: session.error ?? editor.baselineError,
    actions: {
      onRevert: () => editor.onPanelRevert?.(changed),
      onSave: onPanelSave,
      revertDisabled: inactive,
      saveDisabled: inactive || session.ephemeral,
    },
  };
}
