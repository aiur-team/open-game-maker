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
/**
 * Some of a group have a colour of their own. The value says which ones, in short, so that another mixture is another
 * value. No step can ask for one.
 */
export const isMixed = (value: unknown): boolean => typeof value === 'string' && value.startsWith('mixed~');
function mixture(colours: readonly string[]): string {
  let hash = 0x811c9dc5;
  for (const char of colours.join()) hash = Math.imul(hash ^ char.charCodeAt(0), 0x01000193) >>> 0;
  return `mixed~${hash.toString(36)}`;
}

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
  const all = kinds.filter(({ group }) => group === who.group).map(({ id, group }) => tint(group, id));
  return new Set(all).size === 1 ? all[0] : mixture(all);
}

/** The value a step gives it. Nothing if the step does not fit. */
export function nextChatValue({ widget, look }: ChatSettingDecl, now: unknown, step: ChatStep): Settable | undefined {
  return look && step.to === OWN_COLOUR ? OWN_COLOUR : nextValue(widget, now, step);
}

/**
 * What to write in the game's setting, so that this has the value. A mixture comes from the globals it was read in, where
 * each kind of the group had its colour.
 */
export function withChatValue(
  { control, look }: ChatSettingDecl,
  globals: Globals,
  value: Settable,
  from?: Globals,
): unknown {
  if (!look) return value;
  const { who, kinds } = look;
  const looks = looksIn(globals, control);
  const tint = value === OWN_COLOUR ? null : String(value);
  if ('group' in who) {
    const next = setLook(looks, who, { tint: isMixed(value) ? null : tint }, kinds);
    const was = isMixed(value) && from ? looksIn(from, control) : {};
    const keys: LookKey[] = [
      `group:${who.group}`,
      ...kinds.flatMap(({ id, group }) => (group === who.group ? [`kind:${id}` as const] : [])),
    ];
    for (const key of keys) if (was[key]) next[key] = was[key];
    return next;
  }
  const { group } = kinds.find(({ id }) => id === who.kind)!;
  const all = looks[`group:${group}`];
  if (tint !== null || !all) return setLook(looks, who, { tint }, kinds);
  // One of a coloured group in its own colour: the others get the colour one by one.
  const next = { ...looks };
  delete next[`group:${group}`];
  for (const kind of kinds) if (kind.group === group) next[`kind:${kind.id}`] ??= all;
  delete next[`kind:${who.kind}`];
  return next;
}
