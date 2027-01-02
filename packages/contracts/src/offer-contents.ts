import { z } from 'zod';

const Digest = z.string().regex(/^[0-9a-f]{64}$/u);

const named = z.strictObject({
  kind: z.enum(['scene', 'preset', 'fight']),
  name: z.string(),
  change: z.enum(['new', 'changed', 'deleted']),
});

/** What a copy offers to its original, compared with the last commit that both have (#4912). */
export const OfferContents = z.strictObject({
  /** How many values of the design differ. */
  values: z.number().int().nonnegative(),
  saved: z.array(named),
  assets: z.boolean(),
  /** Everything else is code: taking the offer runs it in the original. `files` stops at a limit, `count` doesn't. */
  code: z.strictObject({ files: z.array(z.string()), count: z.number().int().nonnegative() }),
  /** The commits that go along, newest first, up to a limit. */
  history: z.strictObject({
    commits: z.array(z.strictObject({ subject: z.string(), at: z.string() })),
    count: z.number().int().nonnegative(),
  }),
  /** All files of an offer that was sent, in one name. */
  digest: Digest.optional(),
});
export type OfferContents = z.infer<typeof OfferContents>;

/**
 * A scene, preset, fight or asset that both changed since the last commit that both have: one of the two is taken whole.
 * `code` is a file of a takeover (#4996), named by its path: the choice counts for the places that both changed.
 */
export const SavedClash = z.strictObject({
  kind: z.enum([...named.shape.kind.options, 'asset', 'code']),
  id: z.string(),
  name: z.string(),
  here: z.enum(['changed', 'deleted']),
  offered: z.enum(['changed', 'deleted']),
  /** Stands for what is here, so that a choice counts only for what its owner saw. */
  seen: z.string().optional(),
});
export type SavedClash = z.infer<typeof SavedClash>;

/** Only git has these, so `seen` comes from there. The studio has the scenes, presets and fights itself. */
export const clashesInGit = <T extends Pick<SavedClash, 'kind'>>(clash: T): clash is T & { kind: 'asset' | 'code' } =>
  clash.kind === 'asset' || clash.kind === 'code';

/** A scene, preset or fight that a taken offer brings into Main, with its files; without any, it deletes it. */
export const OfferedSave = z.strictObject({
  ...{ kind: named.shape.kind, id: z.string(), name: z.string() },
  files: z.array(z.strictObject({ path: z.string(), content: z.string() })),
});
export type OfferedSave = z.infer<typeof OfferedSave>;

/** What the original's owner decided about an offer, besides the design. */
export const OfferTake = z.strictObject({
  sha: z.string().regex(/^[0-9a-f]{40}$/u),
  /** The clashes where theirs stays, as `scene/<id>`. */
  keep: z.array(z.string()),
});
export type OfferTake = z.infer<typeof OfferTake>;
