import type { ReactNode } from 'react';

import type { EditorAction } from '@ogm/contracts/browser';

import { useEditorControls, useEditorShell } from '../shell';
import { ButtonRow, PanelButton } from './ButtonRow';
import { hasInput, isLocked } from './control-inputs';
import { keepInputKeys } from './keys';
import { SettingRow } from './SettingRow';

/**
 * A list of the game's settings: a category's gear and an ordinary chip draw the same one (V2SettingsArena, V2SettingsMap
 * and V2LokiTuning, each .dc.html). Under the settings come the game's own buttons, then Revert and Save as default.
 */
export function SettingsList({
  controls,
  actions = [],
  children,
}: {
  /** Ids of the game's declared controls. */
  controls: readonly string[];
  actions?: readonly EditorAction[];
  /** The editor's own buttons for this list. */
  children?: ReactNode;
}) {
  const { editor } = useEditorShell();
  const { frame, session } = editor;
  const list = useEditorControls(controls);
  const rows = list.contexts.filter(({ control }) => hasInput(control));
  const pairs = actions.flatMap((_, index) => (index % 2 ? [] : [actions.slice(index, index + 2)]));
  const { onRevert, onSave, revertDisabled, saveDisabled, saveDisabledReason } = list.actions;
  return (
    <div className="set" onKeyDown={keepInputKeys}>
      {frame?.state().errorCode === 'apply_failed' ? (
        <p role="alert">The game refused this change. Revert it, then try again.</p>
      ) : null}
      {list.error ? <p role="alert">{list.error}</p> : null}
      {rows.map((context) => {
        const { control, prefab, targets } = context;
        return (
          <SettingRow
            /* A drag belongs to the thing it began on, so another thing gets another row. */
            key={`${control.id} ${control.scope === 'instance' ? targets : prefab}`}
            context={context}
            disabled={isLocked(session)}
            changed={list.changedIds.has(control.id)}
            onReset={() => list.reset(control.id)}
            resetDisabled={list.disabled}
          />
        );
      })}
      {children}
      {pairs.map((pair) => (
        <ButtonRow key={pair[0]!.id}>
          {pair.map(({ id, label }) => (
            <PanelButton
              key={id}
              tone={id === actions.at(-1)!.id ? 'go' : 'ghost'}
              disabled={session.readOnly}
              onClick={() => editor.onPanelAction?.(id)}
            >
              {label}
            </PanelButton>
          ))}
        </ButtonRow>
      ))}
      {rows.length ? (
        <ButtonRow>
          <PanelButton tone="ghost" disabled={revertDisabled} onClick={onRevert}>
            Revert
          </PanelButton>
          <PanelButton
            tone="go"
            disabled={saveDisabled || Boolean(saveDisabledReason)}
            title={saveDisabledReason}
            onClick={onSave}
          >
            Save as default
          </PanelButton>
        </ButtonRow>
      ) : null}
    </div>
  );
}
