import type { EditorField, Entity } from '@ogm/contracts/browser';
import { canonical } from '@ogm/design-log/browser';

import { GlassDevControl, GlassSegmented, GlassSlider } from '../../../components/glass';
import { EditorFields, fieldDefaults } from '../fields/EditorFields';
import { controlContext } from '../Inspector';
import { ButtonRow, PanelButton } from '../settings/ButtonRow';
import { Action } from './Action';
import { OneOrAll, useOneOrAll } from './OneOrAll';
import { hasInput } from '../settings/control-inputs';
import { keepInputKeys } from '../settings/keys';
import { SettingRow } from '../settings/SettingRow';
import { useDraft } from '../settings/use-draft';
import { useEditorShell } from '../shell';
import type { CanvasThings, Own, PlacedThing } from '../tools/placed-things';
import { PositionRow } from './PositionRow';
import { Tags } from './Tags';

/** `among` are the things a value is for, the shown one with them. */
type RowProps = { things: CanvasThings; thing: PlacedThing; among: readonly PlacedThing[]; disabled: boolean };
const idsOf = (things: readonly PlacedThing[]) => things.map(({ id }) => id);
const NO_FIELDS: readonly EditorField[] = [];

/**
 * A placed thing, with the same rows and actions on every canvas, in the order of V2PlaceEdit.dc.html. What that board
 * does not draw (prototypes/ui/editor-properties) ends the list. A row is missing only where the game cannot do it. A
 * locked thing stays where it is and as large as it is.
 */
export function ThingProperties({ things, thing }: { things: CanvasThings; thing: PlacedThing }) {
  const { editor, openProperties, size } = useEditorShell();
  const { chip, facing, id, spot } = thing;
  const { disabled } = things;
  const locked = thing.thing.locked === true;
  const fixed = disabled || locked;
  const oneOrAll = useOneOrAll(things, thing);
  const { isAll, among = [thing] } = oneOrAll;
  /* Other rows for the other choice, so a value that still rests is saved for the things it was made for. */
  const whom = isAll ? 'all' : 'one';
  const entity = things.map ? undefined : editor.session.doc.entities[id];
  const remove = { disabled: fixed, onClick: () => things.remove([id]) };
  const rows = (
    <>
      {things.error ? <p role="alert">{things.error}</p> : null}
      <OneOrAll {...oneOrAll} />
      <div className="fixed" data-locked={locked || undefined}>
        {isAll ? null : typeof facing === 'number' ? (
          <SliderRow
            {...{ things, thing, among, disabled: fixed }}
            {...{ label: 'Facing', value: facing, min: 0, max: 345, step: 15 }}
            read={() => facing}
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
            key={`size ${whom}`}
            {...{ things, thing, disabled: fixed }}
            among={among.filter(({ thing }) => !thing.locked)}
            read={({ thing }) => thing.size ?? 1}
            {...{ label: 'Size', value: thing.thing.size ?? 1, min: chip.size[0], max: chip.size[1], step: 0.05 }}
            say={(factor) => `${Number(factor.toFixed(2))}×`}
            change={(factor) => ({ thing: { size: factor } })}
          />
        ) : null}
      </div>
      <Fields key={`fields ${whom}`} things={things} thing={thing} among={among} disabled={disabled} />
      {entity ? <Settings key={`settings ${whom}`} entity={entity} ids={idsOf(among)} disabled={disabled} /> : null}
      {isAll ? null : (
        <div className="fixed" data-locked={locked || undefined}>
          <PositionRow spot={spot} disabled={fixed} onMove={(to) => things.put(id, to)} />
        </div>
      )}
    </>
  );
  const rest = (
    <>
      <Tags key={`tags ${whom}`} things={things} thing={thing} among={among} disabled={disabled} />
      {isAll ? null : (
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
          {size === 'desktop' ? (
            <Action icon="trash" {...remove}>
              Delete
            </Action>
          ) : null}
        </ButtonRow>
      )}
    </>
  );
  /* The computer's boards have no Done: the cards stay beside the thing. */
  if (size === 'desktop')
    return (
      <div className="set" onKeyDown={keepInputKeys}>
        {rows}
        {rest}
      </div>
    );
  return (
    <>
      <div className="set" onKeyDown={keepInputKeys}>
        {rows}
        {isAll ? null : (
          <ButtonRow>
            <PanelButton tone="ghost" {...remove}>
              Delete
            </PanelButton>
            <PanelButton tone="go" onClick={() => openProperties(undefined)}>
              Done
            </PanelButton>
          </ButtonRow>
        )}
      </div>
      <div className="set beyond" onKeyDown={keepInputKeys}>
        {rest}
      </div>
    </>
  );
}

/** A number of the thing itself. One drag is one step, and the game shows it on the way where it can. */
function SliderRow({
  things,
  among,
  disabled,
  label,
  value,
  read,
  say,
  change,
  ...range
}: RowProps & {
  label: string;
  value: number;
  read(thing: PlacedThing): number;
  min: number;
  max: number;
  step: number;
  say(value: number): string;
  change(value: number): Own;
}) {
  const { preview } = things;
  const { draft, move, row } = useDraft({
    isSaved: (next) => among.every((thing) => read(thing) === next),
    save: (next) => things.set(idsOf(among), change(Number(next))),
    preview: preview && ((next) => preview(idsOf(among), change(Number(next)))),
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

/** What the game declares for the things of its chip. Only the fields that were changed go to the others. */
function Fields({ things, thing, among, disabled }: RowProps) {
  const { chip, data: saved } = thing;
  const fields = chip?.fields ?? NO_FIELDS;
  /* The game gets every field, so what the panel shows is what it plays. */
  const after = (edits: unknown) => (data: Record<string, unknown>) => {
    const next = { ...data, ...fieldDefaults(fields, data), ...(edits as Record<string, unknown>) };
    return Object.fromEntries(Object.entries(next).filter(([, value]) => value !== undefined));
  };
  const { draft, move, pick, row } = useDraft({
    isSaved: (edits) => among.every(({ data }) => canonical(after(edits)(data)) === canonical(data)),
    save: (edits) => things.set(idsOf(among), { data: after(edits) }),
  });
  if (!fields.length) return null;
  return (
    <div className="host" {...row}>
      <EditorFields
        fields={fields}
        values={draft ? after(draft.value)(saved) : saved}
        disabled={disabled}
        onChange={(field, value) => {
          const kind = fields.find((entry) => entry.id === field)?.kind;
          const edits = { ...(draft?.value as object | undefined), [field]: value };
          (kind === 'slider' || kind === 'range' ? move : pick)(edits);
        }}
      />
    </div>
  );
}

/** The settings of the design that belong to one thing. */
function Settings({ entity, ids, disabled }: { entity: Entity; ids: readonly string[]; disabled: boolean }) {
  const { controls, editor } = useEditorShell();
  return controls
    .filter((control) => control.scope !== 'global' && hasInput(control))
    .map((control) => {
      const context = controlContext(control, editor.session.doc, entity);
      return context ? (
        <SettingRow key={control.id} context={{ ...context, targets: [...ids] }} disabled={disabled} />
      ) : null;
    });
}
