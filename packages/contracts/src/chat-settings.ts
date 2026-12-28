import type { ControlDecl } from './game-editor.js';
import type { ChatStep, Settable } from './editor-change.js';
import { isChatSetting, nextValue } from './editor-change.js';
import { looksSchema, setLook, type LookGroup, type LookKey, type LookKind, type Looks } from './looks.js';

type Globals = Readonly<Record<string, unknown>>;
type Look = { who: { group: LookGroup } | { kind: string }; kinds: readonly LookKind[] };

/**
 * Something the chat can change by name: one of the game's settings, or the colour of its enemies or of one kind of
 * figure, which the game keeps together in one setting (`look.things`).
 */
export type ChatSettingDecl = Pick<ControlDecl, 'id' | 'label' | 'widget'> & {
  /** The game's setting that holds it. */
  control: ControlDecl;
  look?: Look;
};

/** Figures in the colours the game gave them. */
export const OWN_COLOUR = 'own';
/** Some of a group have a colour of their own. No step can ask for this. */
export const MIXED_COLOURS = 'mixed';

const GROUPS: Record<LookGroup, string> = {
  enemy: 'All enemies',
  player: 'All players',
  friend: 'All friends',
  pickup: 'All pickups',
  scenery: 'All scenery',
};

/** Everything the chat may change. What is not here becomes a task. */
export function chatSettingsOf(controls: readonly ControlDecl[]): ChatSettingDecl[] {
  return controls.flatMap((control): ChatSettingDecl[] => {
    const { id, label, widget } = control;
    if (isChatSetting(control)) return [{ id, label, widget, control }];
    if (widget.kind !== 'looks') return [];
    const { kinds } = widget;
    const colour = (at: string, name: string, who: Look['who']): ChatSettingDecl => ({
      ...{ id: `${id}@${at}`, label: name, widget: { kind: 'color' }, control, look: { who, kinds } },
    });
    const groups = [...new Set(kinds.map(({ group }) => group))];
    return [
      // A group of one is that one.
      ...groups
        .filter((group) => kinds.filter((kind) => kind.group === group).length > 1)
        .map((group) => colour(`group:${group}`, GROUPS[group], { group })),
      ...kinds.map((kind) => colour(`kind:${kind.id}`, kind.label, { kind: kind.id })),
    ];
  });
}

const looksIn = (globals: Globals, { id }: ControlDecl): Looks => looksSchema.safeParse(globals[id]).data ?? {};

/** What the design has for it now. */
export function chatValue({ control, look }: ChatSettingDecl, globals: Globals): unknown {
  if (!look) return globals[control.id] ?? control.default;
  const looks = looksIn(globals, control);
  const tint = (group: LookGroup, kind?: string) =>
    (kind !== undefined && looks[`kind:${kind}`]?.tint) || looks[`group:${group}`]?.tint || OWN_COLOUR;
  const { who, kinds } = look;
  if ('kind' in who) return tint(kinds.find(({ id }) => id === who.kind)!.group, who.kind);
  const all = new Set(kinds.filter(({ group }) => group === who.group).map(({ id, group }) => tint(group, id)));
  return all.size === 1 ? [...all][0] : MIXED_COLOURS;
}

/** The value a step gives it. Nothing if the step does not fit. */
export function nextChatValue({ widget, look }: ChatSettingDecl, now: unknown, step: ChatStep): Settable | undefined {
  return look && step.to === OWN_COLOUR ? OWN_COLOUR : nextValue(widget, now, step);
}

/**
 * What to write in the game's setting, so that this has the value. With the globals the value was read from, a group
 * gets back the colour of each of its kinds.
 */
export function withChatValue(
  { control, look }: ChatSettingDecl,
  globals: Globals,
  value: Settable,
  from?: Globals,
): unknown {
  if (!look) return value;
  const { who, kinds } = look;
  const looks = setLook(looksIn(globals, control), who, { tint: value === OWN_COLOUR ? null : String(value) }, kinds);
  if (!from) return looks;
  const keys: LookKey[] =
    'kind' in who
      ? [`kind:${who.kind}`]
      : [
          `group:${who.group}`,
          ...kinds.flatMap(({ id, group }) => (group === who.group ? [`kind:${id}` as const] : [])),
        ];
  const was = looksIn(from, control);
  for (const key of keys) {
    delete looks[key];
    if (was[key]) looks[key] = was[key];
  }
  return looks;
}
