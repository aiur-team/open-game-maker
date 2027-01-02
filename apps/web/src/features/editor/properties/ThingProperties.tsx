import type { EditorField } from '@ogm/contracts/browser';
import { canonical } from '@ogm/design-log/browser';

import { GlassDevControl, GlassSegmented, GlassSlider } from '../../../components/glass';
import { EditorFields, fieldDefaults } from '../fields/EditorFields';
import { ButtonRow, PanelButton } from '../settings/ButtonRow';
import { Action } from './Action';
import { KindColour } from './LookRow';
import { OneOrAll, useOneOrAll } from './OneOrAll';
import { hasInput } from '../settings/control-inputs';
import { listKeys } from '../settings/keys';
import { SettingRow } from '../settings/SettingRow';
import { useDraft } from '../settings/use-draft';
import { useEditorControls, useEditorShell } from '../shell';
import type { CanvasThings, Own, PlacedThing } from '../tools/placed-things';
import { PositionRow, Stepper } from './PositionRow';
import { Tags } from './Tags';

/** `among` are the things a value is for, the shown one with them. */
type RowProps = { things: CanvasThings; thing: PlacedThing; among: readonly PlacedThing[]; disabled: boolean };
const idsOf = (things: readonly PlacedThing[]) => things.map(({ id }) => id);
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
  const oneOrAll = useOneOrAll(things, thing);
  const { isAll, among = [thing] } = oneOrAll;
  const way = compass(facing);
  /* Other rows for the other choice, so a value that still rests is saved for the things it was made for. */
  const whom = isAll ? 'all' : 'one';
  const entity = things.map ? undefined : editor.session.doc.entities[id];
  return (
    <div className="set" onKeyDown={listKeys}>
      {things.error ? <p role="alert">{things.error}</p> : null}
      <OneOrAll {...oneOrAll} />
      <div className="fixed" data-locked={locked || undefined}>
        {isAll ? null : <PositionRow spot={spot} disabled={fixed} onMove={(to) => things.put(id, to)} />}
        {isAll || !way ? null : (
          <GlassDevControl label="Facing">
            <GlassSegmented
              label="Facing"
              value={way.now}
              disabled={fixed}
              options={way.ways.map((value) => ({ value, label: value }))}
              onValueChange={(value) => things.set([id], { facing: way.save(value) })}
            />
          </GlassDevControl>
        )}
      </div>
      {isAll || thing.wave === undefined ? null : (
        <GlassDevControl label="Wave">
          <Stepper
            {...{ name: 'Wave', label: 'Wave', step: 1, disabled, value: thing.wave }}
            onChange={(change) => {
              const wave = waveOf(change(thing.wave ?? 1));
              /* Past either end nothing changes, and Undo gets no empty step. */
              if (wave !== thing.wave) things.set([id], { wave });
            }}
          />
        </GlassDevControl>
      )}
      <div className="fixed" data-locked={locked || undefined}>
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
      {entity ? <Settings key={`settings ${whom}`} ids={idsOf(among)} disabled={disabled} /> : null}
      {isAll || oneOrAll.count < 2 ? <KindColour kind={thing.kind} disabled={disabled} /> : null}
      <Tags key={`tags ${whom}`} things={things} thing={thing} among={among} disabled={disabled} />
      {isAll ? null : (
        <>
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
        </>
      )}
    </div>
  );
}

/** Which way a thing looks, seen from above. One that turns freely may look between two of them. */
function compass(facing: PlacedThing['facing']) {
  if (typeof facing === 'number')
    return {
      ways: COMPASS,
      now: COMPASS.find((way) => DEGREES[way] === facing) ?? '',
      save: (way: string): number | string => DEGREES[way as keyof typeof DEGREES],
    };
  return (
    facing && {
      ways: [...facing.ways].sort((one, other) => 'NESW'.indexOf(one) - 'NESW'.indexOf(other)),
      now: facing.now,
      save: (way: string): number | string => way,
    }
  );
}
/** A wave is a whole number from 1 to 20, as `ArenaPlacement.wave`; what is not a number is the first. */
const waveOf = (typed: number) => Math.min(20, Math.max(1, Math.round(typed) || 1));

/** A thing that is not turned looks at the creator. */
const COMPASS = ['N', 'E', 'S', 'W'] as const;
const DEGREES = { N: 180, E: 90, S: 0, W: 270 };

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

/** The settings of the design that belong to these things, each with its way back once it differs in one of them. */
function Settings({ ids, disabled }: { ids: readonly string[]; disabled: boolean }) {
  const { controls, editor } = useEditorShell();
  const own = controls.filter((control) => control.scope !== 'global' && hasInput(control));
  const list = useEditorControls(own.map(({ id }) => id));
  return list.contexts.map((context) => {
    const { id } = context.control;
    const changes = list.changed.filter(
      ({ context: { control, targets } }) =>
        control.id === id && targets !== 'global' && targets.some((target) => ids.includes(target)),
    );
    return (
      <SettingRow
        key={id}
        context={{ ...context, targets: [...ids] }}
        disabled={disabled}
        changed={changes.length > 0}
        onReset={() => editor.onPanelRevert?.(changes)}
        resetDisabled={list.disabled}
      />
    );
  });
}
