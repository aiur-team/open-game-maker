import { z } from 'zod';

/**
 * What a creator gives a placed thing beside its place, in the same shape on every canvas. Absent means the default. It
 * lives in `props.thing` of a design entity or a scene piece and in `ArenaPlacement.thing`; read and write it with
 * `thingOf` and `withThing`. Scene schemas are strict in every build, so it can't be a key beside `props` there.
 */
export const thingSchema = z.looseObject({
  name: z.string().min(1).max(40).optional(),
  /** Ids from the manifest's `editor.tags`, or free labels. */
  tags: z.array(z.string().min(1).max(32)).max(8).optional(),
  /** Things with the same id are one group. */
  group: z.string().min(1).max(64).optional(),
  locked: z.literal(true).optional(),
  /** A factor, within the `size` of the chip it was placed from. */
  size: z.number().finite().positive().optional(),
  /** This one thing's own colour. It wins over the saved colour of its kind (`looks.ts`). */
  tint: z
    .string()
    .regex(/^#[0-9a-f]{6}$/)
    .optional(),
});
export type Thing = {
  name?: string;
  tags?: string[];
  group?: string;
  locked?: true;
  size?: number;
  tint?: string;
};

/** Names one placed thing. `kind` is an entity's prefab, a placement's asset or enemy, or a scene piece's item or asset. */
export type ThingRef = { canvas: 'level' | 'arena' | 'scene'; id: string; kind: string };

type Holder = { thing?: unknown; props?: Record<string, unknown> };
/** A new value per key; `undefined` takes it off. */
export type ThingChange = { [K in keyof Thing]?: Thing[K] | undefined };

/** Only arena placements have an `enemy`. */
const isPlacement = (holder: object) => 'enemy' in holder;

/**
 * The thing's own values, for hosts and games. A scene piece's `lockedBy: 'creator'` is not `locked`: every save by a
 * person stamps it on what they changed, so reading it as a lock would freeze all they made.
 */
export function thingOf(holder: object): Thing {
  const { thing, props } = holder as Holder;
  const stored = isPlacement(holder) ? thing : props?.thing;
  if (typeof stored !== 'object' || stored === null || Array.isArray(stored)) return {};
  /* Key by key: a name that is too long must not take the lock with it. A key of a newer app is kept. */
  const shape: Record<string, z.ZodType | undefined> = thingSchema.shape;
  return Object.fromEntries(
    Object.entries(stored).filter(([key, value]) => !Object.hasOwn(shape, key) || shape[key]!.safeParse(value).success),
  );
}

const isDefault = ([key, value]: [string, unknown]) =>
  value === undefined ||
  value === '' ||
  (key === 'size' && value === 1) ||
  (Array.isArray(value) && value.length === 0);

/** A copy of the holder with the change made. A thing with nothing set leaves no trace. */
export function withThing<T extends object>(holder: T, change: ThingChange): T {
  const entries = Object.entries({ ...thingOf(holder), ...change }).filter((entry) => !isDefault(entry));
  const thing = entries.length ? Object.fromEntries(entries) : undefined;
  if (isPlacement(holder)) {
    const { thing: _before, ...rest } = holder as Holder;
    return (thing ? { ...rest, thing } : rest) as T;
  }
  const { thing: _before, ...props } = (holder as Holder).props ?? {};
  if (thing) return { ...holder, props: { ...props, thing } };
  if (Object.keys(props).length || !('asset' in holder)) return { ...holder, props };
  /* A scene piece had no `props` before its first name. */
  const { props: _empty, ...piece } = holder as Holder;
  return piece as T;
}
