import { z } from 'zod';

const text = z.string().trim().min(1);
const revision = z.string().regex(/^[0-9a-f]{40}$/u);
const version = z
  .string()
  .regex(
    /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-(?:0|[1-9]\d*|\d*[A-Za-z-][0-9A-Za-z-]*)(?:\.(?:0|[1-9]\d*|\d*[A-Za-z-][0-9A-Za-z-]*))*)?(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/u,
  );
const httpsUrl = z
  .string()
  .url()
  .refine((value) => {
    try {
      const url = new URL(value);
      return url.protocol === 'https:' && !url.username && !url.password;
    } catch {
      return false;
    }
  }, 'must be an HTTPS URL without credentials');
const relativePath = z
  .string()
  .regex(/^[A-Za-z0-9._/-]+$/u)
  .refine((path) => path.split('/').every((part) => part !== '' && part !== '.' && part !== '..'), 'invalid path');

const Shim = z
  .object({
    package: z.string().regex(/^@[a-z0-9][a-z0-9._-]*\/[a-z0-9][a-z0-9._-]*$/u),
    entry: text,
    version,
    coreRevision: revision,
  })
  .strict()
  .refine(
    (shim) =>
      shim.entry === shim.package ||
      (shim.entry.startsWith(`${shim.package}/`) &&
        relativePath.safeParse(shim.entry.slice(shim.package.length + 1)).success),
    'entry is outside package',
  )
  .refine((shim) => {
    const prereleaseStart = shim.version.indexOf('-');
    if (prereleaseStart < 0 || shim.version.includes('+')) return false;
    const identifiers = shim.version.slice(prereleaseStart + 1).split('.');
    const short = shim.coreRevision.slice(0, 12);
    /* core-release puts a `g` before an all-digit commit id that starts with 0. */
    const id = /^0\d{11}$/u.test(short) ? `g${short}` : short;
    return identifiers.at(-2) === 'core' && identifiers.at(-1) === id;
  }, 'shim version does not match core revision');

const SupportedRelease = z
  .object({
    version,
    upstream: z.object({ repository: httpsUrl, revision, version: text }).strict(),
    licenses: z.array(z.object({ name: text, scope: text }).strict()).min(1),
    recipe: z
      .object({
        repository: httpsUrl,
        revision,
        path: relativePath,
        sha256: z.string().regex(/^[0-9a-f]{64}$/u),
        patches: z.array(relativePath),
      })
      .strict(),
    shims: z.array(Shim).min(1),
    compatibility: z
      .object({
        devices: z.array(text).min(1),
        controls: z.array(text).min(1),
        editor: text,
        saves: text,
        limitations: z.array(text),
      })
      .strict(),
    verification: z.object({ date: z.iso.date(), evidence: httpsUrl }).strict(),
  })
  .strict()
  .refine((release) => new Set(release.shims.map((shim) => shim.coreRevision)).size === 1, {
    message: 'all shim packages must use the same core revision',
    path: ['shims'],
  })
  .refine(
    (release) => {
      const pins = new Map<string, { version: string; coreRevision: string }>();
      return release.shims.every((shim) => {
        const prior = pins.get(shim.package);
        if (prior) return prior.version === shim.version && prior.coreRevision === shim.coreRevision;
        pins.set(shim.package, { version: shim.version, coreRevision: shim.coreRevision });
        return true;
      });
    },
    { message: 'entries from one shim package must use the same pin', path: ['shims'] },
  );

export const SupportedGame = z
  .object({
    id: z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/u),
    title: text,
    description: text,
    media: z
      .array(z.object({ kind: z.enum(['image', 'video']), url: httpsUrl, alt: text, credit: text }).strict())
      .min(1),
    releases: z.array(SupportedRelease).min(1),
  })
  .strict()
  .refine((game) => new Set(game.releases.map((release) => release.version)).size === game.releases.length, {
    message: 'release versions must be unique',
    path: ['releases'],
  });
export type SupportedGame = z.infer<typeof SupportedGame>;

/** A curated catalog is separate from an instance's installed Games list. */
export const SupportedGamesCatalog = z
  .object({ schemaVersion: z.literal(1), games: z.array(SupportedGame) })
  .strict()
  .refine((catalog) => new Set(catalog.games.map((game) => game.id)).size === catalog.games.length, {
    message: 'game ids must be unique',
    path: ['games'],
  });
export type SupportedGamesCatalog = z.infer<typeof SupportedGamesCatalog>;
