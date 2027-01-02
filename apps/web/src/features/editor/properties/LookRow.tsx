import {
  OWN_COLOUR,
  chatSettingsOf,
  chatValue,
  isMixed,
  withChatValue,
  type ChatSettingDecl,
} from '@ogm/contracts/browser';
import { LOOK_COLOURS, LOOKS_CONTROL_ID } from '@ogm/contracts/looks';

import { GlassDevSwatches } from '../../../components/glass';
import type { Compared } from '../settings/compare';
import { isLocked } from '../settings/control-inputs';
import { SettingFrame } from '../settings/SettingFrame';
import { useEditorShell } from '../shell';

type Colours = NonNullable<ReturnType<typeof useColours>>;

/** The colours of the game's figures, with the names and the values the chat has for them. None where it declares none. */
export function useColours() {
  const { controls, editor } = useEditorShell();
  const control = controls.find(({ id, widget }) => id === LOOKS_CONTROL_ID && widget.kind === 'looks');
  if (control?.widget.kind !== 'looks') return undefined;
  const { kinds } = control.widget;
  const { globals } = editor.session.doc;
  const all = chatSettingsOf([control]);
  const isGiven = (colour: ChatSettingDecl) => {
    const value = chatValue(colour, globals);
    return value !== OWN_COLOUR && !isMixed(value);
  };
  /* A group in one colour is one row, and its kinds have none of their own. */
  const groups = all.filter((colour) => 'group' in colour.look!.who && isGiven(colour));
  const isInGroup = (kind: string) => {
    const group = kinds.find(({ id }) => id === kind)?.group;
    return groups.some(({ look }) => 'group' in look!.who && look!.who.group === group);
  };
  return {
    id: control.id,
    /** The one a placed thing of this kind has, by its own name or by the asset it is drawn from. */
    of(kind: string) {
      const found = kinds.find(({ id }) => id === kind) ?? kinds.find(({ assets }) => assets?.includes(kind));
      return all.find(({ look }) => 'kind' in look!.who && look!.who.kind === found?.id);
    },
    changed: [
      ...groups,
      ...all.filter((colour) => 'kind' in colour.look!.who && isGiven(colour) && !isInGroup(colour.look!.who.kind)),
    ],
  };
}

/** The colour of every figure of a placed thing's kind (#4484). */
export function KindColour({ kind, disabled }: { kind: string; disabled: boolean }) {
  const colour = useColours()?.of(kind);
  return colour ? <LookRow colour={colour} label="Colour" disabled={disabled} /> : null;
}

/** Every colour that figures were given, each with its way back. */
export function ChangedColours({ colours, compared }: { colours: Colours; compared: Compared }) {
  const looks = compared.get(colours.id);
  return colours.changed.map((colour) => (
    <LookRow
      key={colour.id}
      colour={colour}
      label={colour.label}
      compared={looks && { value: chatValue(colour, { [colours.id]: looks.value }) }}
    />
  ));
}

/** Writes what the chat writes, so each of them shows and takes back what the other did. */
function LookRow({
  colour,
  label,
  disabled = false,
  compared,
}: {
  colour: ChatSettingDecl;
  label: string;
  disabled?: boolean;
  compared?: { value: unknown };
}) {
  const { editor } = useEditorShell();
  const { session, onCommands } = editor;
  const value = chatValue(colour, session.doc.globals);
  const shown = String(compared ? compared.value : value);
  const isOff = disabled || isLocked(session);
  const give = (next: string) => {
    if (next === value) return;
    onCommands(
      ({ globals }) => [
        { op: 'set', control: colour.control.id, targets: 'global', value: withChatValue(colour, globals, next) },
      ],
      colour.label,
    );
  };
  const options = LOOK_COLOURS.map(({ label: name, tint }): { value: string; label: string; color: string } => ({
    value: tint,
    label: name,
    color: tint,
  }));
  /* One of the chat's that is not among them. */
  const isOther = value !== OWN_COLOUR && !options.some((option) => option.value === value);
  if (isOther) options.push({ value: String(value), label: String(value), color: String(value) });
  return (
    <SettingFrame
      context={{ control: { label } }}
      changed={value !== OWN_COLOUR}
      onReset={() => give(OWN_COLOUR)}
      resetDisabled={isOff}
      compared={compared}
    >
      <GlassDevSwatches
        label={label}
        value={shown}
        options={options}
        onValueChange={give}
        disabled={isOff || compared !== undefined}
      />
    </SettingFrame>
  );
}
