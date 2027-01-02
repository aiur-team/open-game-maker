import { z } from 'zod';

/** The control that holds the colours of a game's figures. One per game; the SDK draws it. */
export const LOOKS_CONTROL_ID = 'look.things';
export const MAX_LOOKS = 60;

export const lookGroupSchema = z.enum(['enemy', 'player', 'friend', 'pickup', 'scenery']);
export type LookGroup = z.infer<typeof lookGroupSchema>;

export const lookKindIdSchema = z
  .string()
  /* The length is in the pattern: a key of the saved value keeps only that. */
  .regex(/^[a-z0-9][a-z0-9._-]{0,63}$/);

const lookSchema = z.strictObject({
  tint: z
    .string()
    .regex(/^#[0-9a-f]{6}$/)
    .optional(),
});
export type Look = z.infer<typeof lookSchema>;

/** The colours the editor offers by hand, as drawn in prototypes/ui/editor-chat-shows. The chat may set any other. */
export const LOOK_COLOURS = [
  { label: 'Red', tint: '#d03030' },
  { label: 'Blue', tint: '#2f6bff' },
  { label: 'Green', tint: '#3fa34d' },
  { label: 'Gold', tint: '#e0b030' },
] as const;

const lookKeySchema = z.union([
  z.templateLiteral(['group:', lookGroupSchema]),
  z.templateLiteral(['kind:', lookKindIdSchema]),
]);
export type LookKey = `group:${LookGroup}` | `kind:${string}`;

/** The saved value: `{ "group:enemy": { "tint": "#2f6bff" } }`. A kind's own entry wins over its group's. */
export const looksSchema = z
  .record(lookKeySchema, lookSchema)
  .refine((looks) => Object.keys(looks).length <= MAX_LOOKS, `at most ${MAX_LOOKS} looks`);
export type Looks = Partial<Record<LookKey, Look>>;

export type LookKind = { id: string; label: string; group: LookGroup; assets?: string[] };

/**
 * The next saved value after one change; `tint: null` takes the colour off. Setting a group also takes the colour off
 * each of its kinds, so "all enemies" leaves none in the colour it had before.
 */
export function setLook(
  looks: Looks,
  who: { group: LookGroup } | { kind: string },
  change: { tint: string | null },
  kinds: readonly Pick<LookKind, 'id' | 'group'>[],
): Looks {
  const next = { ...looks };
  const key: LookKey = 'group' in who ? `group:${who.group}` : `kind:${who.kind}`;
  if ('group' in who) for (const { id, group } of kinds) if (group === who.group) delete next[`kind:${id}`];
  if (change.tint === null) delete next[key];
  else next[key] = { tint: change.tint };
  return next;
}
