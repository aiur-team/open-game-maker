import type { ReactNode } from 'react';

import type { EditorField, Entity } from '@ogm/contracts/browser';
import { canonical } from '@ogm/design-log/browser';

import { GlassDevControl, GlassSegmented, GlassSlider } from '../../../components/glass';
import { EditorFields, fieldDefaults } from '../fields/EditorFields';
import { controlContext } from '../Inspector';
import { ButtonRow, PanelButton } from '../settings/ButtonRow';
import { hasInput } from '../settings/control-inputs';
import { keepInputKeys } from '../settings/keys';
import { SettingRow } from '../settings/SettingRow';
import { useDraft } from '../settings/use-draft';
import { EditorIcon, useEditorShell } from '../shell';
import { isRecord, type CanvasThings, type Own, type PlacedThing } from '../tools/placed-things';
import { PositionRow } from './PositionRow';

type RowProps = { things: CanvasThings; thing: PlacedThing; disabled: boolean };
const NO_FIELDS: readonly EditorField[] = [];

/**
 * A placed thing, with the same rows and actions on every canvas (prototypes/ui/editor-properties). A row is missing
 * only where the game cannot do it. A locked thing stays where it is and as large as it is.
 */
export function ThingProperties({ things, thing }: { things: CanvasThings; thing: PlacedThing }) {
  const { editor, openProperties, size } = useEditorShell();
  const { chip, facing, id, spot } = thing;
  const { disabled } = things;
  const locked = thing.thing.locked === true;
  const fixed = disabled || locked;
  const entity = things.map ? undefined : editor.session.doc.entities[id];
  return (
    <div className="set" onKeyDown={keepInputKeys}>
      {things.error ? <p role="alert">{things.error}</p> : null}
      <div className="fixed" data-locked={locked || undefined}>
        <PositionRow spot={spot} disabled={fixed} onMove={(to) => things.put(id, to)} />
        {typeof facing === 'number' ? (
          <SliderRow
            {...{ things, thing, disabled: fixed }}
            {...{ label: 'Facing', value: facing, min: 0, max: 345, step: 15 }}
            say={(degrees) => `${Math.round(degrees)}°`}
            change={(degrees) => ({ facing: degrees })}
          />
        ) : facing ? (
          <GlassDevControl label="Facing">
            <GlassSegmented
              label="Facing"
              value={facing.now}
              disabled={fixed}
              options={[...facing.ways]
                .sort((one, other) => 'NESW'.indexOf(one) - 'NESW'.indexOf(other))
                .map((way) => ({ value: way, label: way }))}
              onValueChange={(way) => things.set([id], { facing: way })}
            />
          </GlassDevControl>
        ) : null}
        {chip?.size ? (
          <SliderRow
            {...{ things, thing, disabled: fixed }}
            {...{ label: 'Size', value: thing.thing.size ?? 1, min: chip.size[0], max: chip.size[1], step: 0.05 }}
            say={(factor) => `${Number(factor.toFixed(2))}×`}
            change={(factor) => ({ thing: { size: factor } })}
          />
        ) : null}
      </div>
      <Fields things={things} thing={thing} disabled={disabled} />
      {entity ? <Settings entity={entity} disabled={disabled} /> : null}
      <ButtonRow>
        <Action icon="duplicate" disabled={disabled} onClick={() => things.copy([id])}>
          Copy
        </Action>
        <Action
          icon={locked ? 'unlock' : 'lock'}
          aria-pressed={locked}
          disabled={disabled}
          onClick={() => things.set([id], { thing: { locked: locked ? undefined : true } })}
        >
          {locked ? 'Unlock' : 'Lock'}
        </Action>
        <Action icon="trash" disabled={fixed} onClick={() => things.remove([id])}>
          Delete
        </Action>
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

function Action({
  icon,
  children,
  ...props
}: { icon: 'duplicate' | 'lock' | 'unlock' | 'trash'; children: ReactNode } & Pick<
  Parameters<typeof PanelButton>[0],
  'aria-pressed' | 'disabled' | 'onClick'
>) {
  return (
    <PanelButton tone="ghost" {...props}>
      <EditorIcon name={icon} size={16} />
      {children}
    </PanelButton>
  );
}

/** A number of the thing itself. One drag is one step, and the game shows it on the way where it can. */
function SliderRow({
  things,
  thing: { id },
  disabled,
  label,
  value,
  say,
  change,
  ...range
}: RowProps & {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  say(value: number): string;
  change(value: number): Own;
}) {
  const { preview } = things;
  const { draft, move, row } = useDraft({
    isSaved: (next) => next === value,
    save: (next) => things.set([id], change(Number(next))),
    preview: preview && ((next) => preview(id, change(Number(next)))),
  });
  const shown = draft ? Number(draft.value) : value;
  return (
    <div className="host" {...row}>
      <GlassDevControl label={label}>
        <GlassSlider
          aria-label={label}
          {...range}
          value={shown}
          displayValue={say(shown)}
          disabled={disabled}
          onChange={(event) => move(event.currentTarget.valueAsNumber)}
        />
      </GlassDevControl>
    </div>
  );
}

/** What the game declares for the things of its chip. */
function Fields({ things, thing, disabled }: RowProps) {
  const { chip, data: saved, id } = thing;
  const fields = chip?.fields ?? NO_FIELDS;
  const { draft, move, pick, row } = useDraft({
    isSaved: (next) => canonical(next) === canonical(saved),
    save: (next) => things.set([id], { data: next as Record<string, unknown> }),
  });
  if (!fields.length) return null;
  const data = isRecord(draft?.value) ? draft.value : saved;
  return (
    <div className="host" {...row}>
      <EditorFields
        fields={fields}
        values={data}
        disabled={disabled}
        onChange={(field, value) => {
          /* The game gets every field, so what the panel shows is what it plays. */
          const next = { ...data, ...fieldDefaults(fields, data), [field]: value };
          if (value === undefined) delete next[field];
          const kind = fields.find((entry) => entry.id === field)?.kind;
          (kind === 'slider' || kind === 'range' ? move : pick)(next);
        }}
      />
    </div>
  );
}

/** The settings of the design that belong to one thing. */
function Settings({ entity, disabled }: { entity: Entity; disabled: boolean }) {
  const { controls, editor } = useEditorShell();
  return controls
    .filter((control) => control.scope !== 'global' && hasInput(control))
    .map((control) => {
      const context = controlContext(control, editor.session.doc, entity);
      return context ? <SettingRow key={control.id} context={context} disabled={disabled} /> : null;
    });
}
