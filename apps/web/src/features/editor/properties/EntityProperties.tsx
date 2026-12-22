import type { Entity } from '@ogm/contracts/browser';

import { GlassDevControl, GlassSlider } from '../../../components/glass';
import { entityPose } from '../canvas';
import { controlContext } from '../Inspector';
import { ButtonRow, PanelButton } from '../settings/ButtonRow';
import { hasInput, isLocked } from '../settings/control-inputs';
import { keepInputKeys } from '../settings/keys';
import { SettingRow } from '../settings/SettingRow';
import { useDraft } from '../settings/use-draft';
import { useEditorShell } from '../shell';
import { updateEntityPoseIntent } from '../transactions';
import { PositionRow, type Axis } from './PositionRow';

type RowProps = { entity: Entity; disabled: boolean };

/** A thing in the design: where it stands and the settings its game declares for it. */
export function EntityProperties({ entity }: { entity: Entity }) {
  const { controls, editor, openProperties, size } = useEditorShell();
  const { manifest, session } = editor;
  const disabled = isLocked(session);
  const settings = controls.filter((control) => control.scope !== 'global' && hasInput(control));
  return (
    <div className="set" onKeyDown={keepInputKeys}>
      {session.error ? <p role="alert">{session.error}</p> : null}
      <EntityPosition entity={entity} disabled={disabled} />
      {manifest.gizmos[entity.prefab]?.includes('rotateYaw') ? <Facing entity={entity} disabled={disabled} /> : null}
      {settings.map((control) => {
        const context = controlContext(control, session.doc, entity);
        return context ? <SettingRow key={control.id} context={context} disabled={disabled} /> : null;
      })}
      <ButtonRow>
        <PanelButton tone="ghost" disabled={disabled} onClick={() => editor.onDuplicate(entity.id)}>
          Copy
        </PanelButton>
        <PanelButton
          tone="ghost"
          disabled={disabled}
          onClick={() => {
            editor.onDelete(entity.id);
            openProperties(undefined);
          }}
        >
          Delete
        </PanelButton>
      </ButtonRow>
      {size === 'desktop' ? null : (
        <ButtonRow>
          <PanelButton tone="go" onClick={() => openProperties(undefined)}>
            Done
          </PanelButton>
        </ButtonRow>
      )}
    </div>
  );
}

/** Only the ways its game lets the thing be moved on the canvas. */
function EntityPosition({ entity, disabled }: RowProps) {
  const { editor, sessionStore } = useEditorShell();
  const { dimension, gizmos } = editor.manifest;
  const handles = gizmos[entity.prefab] ?? [];
  const ground: readonly Axis[] = dimension === '2d' ? [0, 1] : [0, 2];
  const axes = ([0, 1, 2] as const).filter((axis) => handles.includes(ground.includes(axis) ? 'translate' : 'elevate'));
  if (!axes.length) return null;
  const pose = entityPose(entity.props);
  return (
    <PositionRow
      position={pose.position}
      axes={axes}
      disabled={disabled}
      onMove={(position) => {
        const { doc, submit } = sessionStore.getState();
        void submit(updateEntityPoseIntent(doc, entity.id, { ...pose, position }, `Moved ${entity.prefab}`));
      }}
    />
  );
}

/** Which way it looks, in the steps the canvas turns it by. */
function Facing({ entity, disabled }: RowProps) {
  const { editor, sessionStore } = useEditorShell();
  const pose = entityPose(entity.props);
  const facing = (((pose.rotationY ?? 0) % 360) + 360) % 360;
  const turned = (doc: typeof editor.session.doc, value: unknown) =>
    updateEntityPoseIntent(doc, entity.id, { ...pose, rotationY: Number(value) }, `Moved ${entity.prefab}`);
  const { draft, move, row } = useDraft({
    isSaved: (value) => value === facing,
    save: (value) => {
      const { doc, submit } = sessionStore.getState();
      void submit(turned(doc, value));
    },
    preview: (value) => turned(editor.session.doc, value),
  });
  const shown = draft ? Number(draft.value) : facing;
  return (
    <div className="host" {...row}>
      <GlassDevControl label="Facing">
        <GlassSlider
          aria-label="Facing"
          min={0}
          max={345}
          step={15}
          value={shown}
          displayValue={`${Math.round(shown)}°`}
          disabled={disabled}
          onChange={(event) => move(event.currentTarget.valueAsNumber)}
        />
      </GlassDevControl>
    </div>
  );
}
