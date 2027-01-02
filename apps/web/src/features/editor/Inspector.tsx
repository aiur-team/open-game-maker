import type { ControlDecl, DesignDoc, EditorCommand, PlacementResult } from '@ogm/contracts/browser';

import { GlassButton } from '../../components/glass';
import { FocusZone } from '../../lib/input';
import { controlContext, type ControlContext } from './control-context';
import { ControlWidget } from './fields/ControlWidget';
import { EDITOR_FOCUS_ZONES } from './focus';
import type { InstanceCountChange } from './instanceCount';

type InspectorProps = {
  doc: DesignDoc;
  selectedIds: readonly string[];
  controls: readonly ControlDecl[];
  editDisabledReason?: string;
  onCommand(command: EditorCommand): void;
  onDelete?(entityId: string): void;
  onDuplicate?(entityId: string): void;
  onInstanceCount?(change: InstanceCountChange): Promise<PlacementResult>;
  onSelect?(ids: string[]): void;
  onPickAsset?(context: ControlContext, opener: HTMLButtonElement): void;
};

export function Inspector({
  doc,
  selectedIds,
  controls,
  editDisabledReason,
  onCommand,
  onDelete,
  onDuplicate,
  onInstanceCount,
  onSelect,
  onPickAsset,
}: InspectorProps) {
  const selected = selectedIds.map((id) => doc.entities[id]).find((entity) => entity !== undefined);
  const visible = controls.flatMap((control) => {
    const context = controlContext(control, doc, selected);
    return context === undefined ? [] : [context];
  });

  return (
    <FocusZone id={EDITOR_FOCUS_ZONES.inspector} className="editor-inspector">
      {!selected && visible.length === 0 ? (
        <div className="inspector-empty">
          <h3>Nothing selected</h3>
          <p>Tap something in your game to change it. Drag it to move it.</p>
          <ul>
            <li>
              <b>R</b> turn
            </li>
            <li>
              <b>Del</b> remove
            </li>
            <li>
              <b>Ctrl+Z</b> undo
            </li>
          </ul>
        </div>
      ) : null}
      {selected ? <h3>{selected.prefab}</h3> : null}
      {selected && (onDelete !== undefined || onDuplicate !== undefined) ? (
        <div className="entity-actions" role="group" aria-label={`This ${selected.prefab}`} title={editDisabledReason}>
          <GlassButton size="sm" disabled={Boolean(editDisabledReason)} onClick={() => onDuplicate?.(selected.id)}>
            Copy
          </GlassButton>
          <GlassButton size="sm" disabled={Boolean(editDisabledReason)} onClick={() => onDelete?.(selected.id)}>
            Remove
          </GlassButton>
        </div>
      ) : null}
      {visible.map((context) => (
        <div className="control-row" key={context.control.id} title={editDisabledReason}>
          <div className="control-heading">
            <span>{context.control.label}</span>
            <small>{context.scopeLabel}</small>
          </div>
          <ControlWidget
            context={context}
            disabled={Boolean(editDisabledReason)}
            onCommand={onCommand}
            onInstanceCount={onInstanceCount}
            onPickAsset={onPickAsset}
          />
        </div>
      ))}
      {doc.globals['scenery.backdrop'] ? (
        <div aria-label="Scene items">
          <h3>Backdrop: {(doc.globals['scenery.backdrop'] as { assetId: string }).assetId}</h3>
          {Object.values(doc.entities)
            .filter((entity) => entity.prefab.startsWith('scenery:'))
            .map((entity) => (
              <GlassButton key={entity.id} size="sm" onClick={() => onSelect?.([entity.id])}>
                {entity.prefab.slice('scenery:'.length)}
              </GlassButton>
            ))}
        </div>
      ) : null}
    </FocusZone>
  );
}
