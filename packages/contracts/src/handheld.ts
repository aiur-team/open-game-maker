import { z } from 'zod';

import { Id } from './api.js';
import { BoundaryVerdict } from './commit.js';
import { IsoTimeSchema, Sha256Schema, StableIdSchema } from './design-log.js';
import { exportTargetSchema, type ExportTarget } from './input-profile.js';

/*
 * Handheld export family (docs/plans/2026-12-11-handheld-export). Device profiles, the manifest `portable` block
 * and bridge messages are PGS-01's (portable.ts); score records are HX-27's (scores.ts); export targets are
 * declared in input-profile.ts so the Player's host.js never imports this file.
 */

/** Targets the MVP API serves; the others answer 501 until their tickets land (HX-42, HX-46, HX-47). */
export const MVP_EXPORT_TARGETS = ['miyoo-mini'] as const satisfies readonly ExportTarget[];

export const EXPORT_MODES = ['personal', 'shareable'] as const;
export type ExportMode = (typeof EXPORT_MODES)[number];
export const exportModeSchema = z.enum(EXPORT_MODES);

export const HANDHELD_FIRMWARES = ['spruce', 'onion', 'minui', 'allium'] as const;
export type HandheldFirmware = (typeof HANDHELD_FIRMWARES)[number];
export const handheldFirmwareSchema = z.enum(HANDHELD_FIRMWARES);

/** Player (ogmrt + host.js + library UI) release version: plain MAJOR.MINOR.PATCH, no pre-release tags. */
export const playerVersionSchema = z.string().regex(/^(0|[1-9]\d{0,3})\.(0|[1-9]\d{0,3})\.(0|[1-9]\d{0,4})$/u);
export type PlayerVersion = z.infer<typeof playerVersionSchema>;
export function comparePlayerVersions(left: PlayerVersion, right: PlayerVersion): -1 | 0 | 1 {
  const a = playerVersionSchema.parse(left).split('.').map(Number);
  const b = playerVersionSchema.parse(right).split('.').map(Number);
  for (let index = 0; index < a.length; index += 1) {
    if (a[index] !== b[index]) return a[index] < b[index] ? -1 : 1;
  }
  return 0;
}

/** Standard §1.3 mini row (24 MB) and §4.2 item 3 (64 KiB saves). */
export const MINI_BUNDLE_MAX_BYTES = 25_165_824;
/** Standard S7 allows a warning band up to 1.25 times the Mini bundle budget. */
export const MINI_PAK_HARD_MAX_BYTES = (MINI_BUNDLE_MAX_BYTES * 5) / 4;
export const MINI_SAVE_MAX_BYTES = 65_536;
export const OGMPAK_MANIFEST_FILE = 'ogmpak.json';
export const HANDHELD_GAME_STAMP_FILE = 'game.json';

const slugSchema = z
  .string()
  .max(64)
  .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/u);
const titleSchema = z.string().min(1).max(80);
// Registered games use prefixed UUIDs. Forks use prefixed stable IDs.
const gameIdSchema = z.union([Id, StableIdSchema]).and(z.string().regex(/^g_/u));
const releaseVersion = z.string().min(1).max(32);
const releaseSeq = z.number().int().nonnegative();
const archiveBytes = z.number().int().positive();
const miniPayloadBytes = archiveBytes.max(MINI_BUNDLE_MAX_BYTES);
/** Relative ASCII path. No segment starts or ends with a dot. */
export const pakPathSchema = z
  .string()
  .max(240)
  .regex(/^(?!__proto__$)(?!.*\.(?:\/|$))[A-Za-z0-9_-][A-Za-z0-9._-]*(?:\/[A-Za-z0-9_-][A-Za-z0-9._-]*)*$/u);

/** A manifest score board (research/saves-scores-sync.md §7). HX-27 imports this for game.ts `scoreboards`. */
export const scoreboardDeclSchema = z.strictObject({
  key: z.string().regex(/^[a-z][a-z0-9-]{0,31}$/u),
  title: z.string().min(1).max(40),
  order: z.enum(['desc', 'asc']),
  unit: z.enum(['points', 'ms', 'count']),
  max: z.number().int().positive().optional(),
  minRunMs: z.number().int().nonnegative().optional(),
});
export type ScoreboardDecl = z.infer<typeof scoreboardDeclSchema>;

export const pakSavesSchema = z.strictObject({
  enabled: z.boolean(),
  saveSchema: z.number().int().nonnegative(),
  migratesFrom: z.number().int().nonnegative().optional(),
  maxBytes: z.number().int().positive().max(MINI_SAVE_MAX_BYTES),
  manualSlots: z.boolean(),
});

export const pakFileSchema = z.strictObject({
  sha256: Sha256Schema,
  size: z.number().int().nonnegative().max(MINI_PAK_HARD_MAX_BYTES),
});

const pakFilesSchema = z
  .unknown()
  .superRefine((files, ctx) => {
    // Zod's record parser skips this key before checking the path schema.
    if (files !== null && typeof files === 'object' && Object.hasOwn(files, '__proto__')) {
      ctx.addIssue({ code: 'custom', path: ['__proto__'], message: 'reserved pak member path' });
    }
  })
  .pipe(z.record(pakPathSchema, pakFileSchema));

const pakShape = {
  v: z.literal(1),
  slug: slugSchema,
  title: titleSchema,
  /** PGS-01 profile id the bundle was built for (`gm export --profile mini`). */
  profile: z.literal('mini'),
  /** `portable.standard` the bundle conforms to. */
  standard: z.literal(1),
  sdk: z.string().min(1).max(64),
  icon: pakPathSchema,
  /** Every member except ogmpak.json itself. */
  files: pakFilesSchema,
  /** Sum of the listed members, excluding tar headers, padding, and the manifest itself. */
  sizeBytes: archiveBytes.max(MINI_PAK_HARD_MAX_BYTES),
  scoreboards: z.array(scoreboardDeclSchema).max(8),
  saves: pakSavesSchema,
};

/** `ogmpak.json`, the first member of a `.ogmpak` (ustar). Immutable per build; no server-assigned ids. */
export const ogmPakManifestSchema = z
  .discriminatedUnion('kind', [
    z.strictObject({
      ...pakShape,
      kind: z.literal('ogm'),
      entry: z.literal('game.js'),
      logical: z.discriminatedUnion('h', [
        z.strictObject({ w: z.literal(320), h: z.literal(240) }),
        z.strictObject({ w: z.literal(640), h: z.literal(480) }),
        z.strictObject({ w: z.literal(752), h: z.literal(560) }),
      ]),
    }),
    z.strictObject({
      ...pakShape,
      kind: z.literal('rom'),
      rom: z.strictObject({ system: z.literal('gba'), file: pakPathSchema, sram: z.literal('srm') }),
    }),
  ])
  .superRefine((pak, ctx) => {
    let total = 0;
    const filePaths = new Set<string>();
    const directoryPaths = new Map<string, string>();
    for (const [path, file] of Object.entries(pak.files)) {
      total += file.size;
      const normalized = path.toLowerCase();
      const segments = path.split('/');
      const root = segments[0]?.toLowerCase();
      if (root === OGMPAK_MANIFEST_FILE || root === HANDHELD_GAME_STAMP_FILE) {
        ctx.addIssue({ code: 'custom', path: ['files', path], message: `reserved metadata path ${root}` });
      }
      let conflict = filePaths.has(normalized) || directoryPaths.has(normalized);
      let directory = '';
      for (const segment of segments.slice(0, -1)) {
        directory = directory ? `${directory}/${segment}` : segment;
        const key = directory.toLowerCase();
        const previousSpelling = directoryPaths.get(key);
        conflict ||= filePaths.has(key) || (previousSpelling !== undefined && previousSpelling !== directory);
        directoryPaths.set(key, previousSpelling ?? directory);
      }
      if (conflict) {
        ctx.addIssue({ code: 'custom', path: ['files', path], message: 'path conflicts with another pak member' });
      }
      filePaths.add(normalized);
    }
    if (total !== pak.sizeBytes)
      ctx.addIssue({
        code: 'custom',
        path: ['sizeBytes'],
        message: `sizeBytes ${pak.sizeBytes} != sum of files ${total}`,
      });
    const launch = pak.kind === 'ogm' ? pak.entry : pak.rom.file;
    for (const path of ['portable.json', 'credits.json', pak.icon, launch])
      if (!Object.hasOwn(pak.files, path))
        ctx.addIssue({ code: 'custom', path: ['files', path], message: `missing ${path}` });
    const keys = pak.scoreboards.map((board) => board.key);
    keys.forEach((key, index) => {
      if (keys.indexOf(key) !== index)
        ctx.addIssue({ code: 'custom', path: ['scoreboards', index, 'key'], message: `duplicate scoreboard ${key}` });
    });
  });
export type OgmPakManifest = z.infer<typeof ogmPakManifestSchema>;

/**
 * The release that names a build, when there is one. The release gate is off today, so a published build may have
 * none (services/api/src/artifacts/published.ts:21-31): all three fields or none. The Player shows `version`, else
 * the last 6 characters of `buildId`.
 */
const releaseFields = {
  releaseId: StableIdSchema.optional(),
  releaseSeq: releaseSeq.optional(),
  version: releaseVersion.optional(),
};
function releaseTriplet(value: { releaseId?: string; releaseSeq?: number; version?: string }, ctx: z.RefinementCtx) {
  const present = [value.releaseId, value.releaseSeq, value.version].filter((field) => field !== undefined).length;
  if (present !== 0 && present !== 3)
    ctx.addIssue({ code: 'custom', path: ['releaseId'], message: 'releaseId, releaseSeq and version go together' });
}

/** `OGM/games/<slug>/<buildId>/game.json`: identity of an installed pak, written by the API or the updater. */
export const handheldGameStampSchema = z
  .strictObject({
    v: z.literal(1),
    gameId: gameIdSchema,
    slug: slugSchema,
    title: titleSchema,
    kind: z.enum(['ogm', 'rom']),
    buildId: StableIdSchema,
    ...releaseFields,
    pakSha256: Sha256Schema,
    pakSizeBytes: archiveBytes,
    /** Present when the pak arrived in an export zip; absent after a Wi-Fi update. */
    exportId: StableIdSchema.optional(),
    installedAt: IsoTimeSchema,
  })
  .superRefine(releaseTriplet);
export type HandheldGameStamp = z.infer<typeof handheldGameStampSchema>;

function matchesHttpPath(url: string, path: string): boolean {
  try {
    const parsed = new URL(url);
    return (parsed.protocol === 'http:' || parsed.protocol === 'https:') && parsed.pathname === path;
  } catch {
    return false;
  }
}

export const playerRuntimeSchema = z
  .strictObject({
    version: playerVersionSchema,
    url: z.url(),
    sha256: Sha256Schema,
    sizeBytes: archiveBytes,
  })
  .superRefine((runtime, ctx) => {
    if (!matchesHttpPath(runtime.url, `/api/v1/devices/me/files/runtime/${runtime.version}`)) {
      ctx.addIssue({ code: 'custom', path: ['url'], message: 'expected the device runtime file URL for this version' });
    }
  });

export const handheldLibraryGameSchema = z
  .strictObject({
    gameId: gameIdSchema,
    slug: slugSchema,
    title: titleSchema,
    kind: z.enum(['ogm', 'rom']),
    buildId: StableIdSchema,
    ...releaseFields,
    minRuntime: playerVersionSchema.optional(),
    /** `${publicOrigin}/api/v1/devices/me/files/games/<gameId>/<buildId>` (HX-24; device bearer, Range). */
    url: z.url(),
    /** sha256 of the .ogmpak file; equals the installed game.json `pakSha256`. */
    sha256: Sha256Schema,
    sizeBytes: archiveBytes,
  })
  .superRefine((game, ctx) => {
    releaseTriplet(game, ctx);
    if (!matchesHttpPath(game.url, `/api/v1/devices/me/files/games/${game.gameId}/${game.buildId}`)) {
      ctx.addIssue({ code: 'custom', path: ['url'], message: 'expected the device game file URL for this build' });
    }
  });
export type HandheldLibraryGame = z.infer<typeof handheldLibraryGameSchema>;

/** GET /api/v1/devices/me/library (device principal). */
export const handheldLibrarySchema = z
  .strictObject({
    v: z.literal(1),
    generatedAt: IsoTimeSchema,
    target: exportTargetSchema,
    device: z.strictObject({ deviceId: StableIdSchema, name: z.string().min(1).max(40) }),
    /** Shown as "Paired to <displayName>"; no user id leaves the server. */
    account: z.strictObject({ displayName: z.string().min(1).max(80) }),
    runtime: playerRuntimeSchema.nullable(),
    games: z.array(handheldLibraryGameSchema).max(200),
    checkAfterSec: z.number().int().min(300).max(604_800),
  })
  .superRefine((library, ctx) => {
    const seen = new Set<string>();
    library.games.forEach((game, index) => {
      for (const field of ['gameId', 'slug'] as const) {
        const key = `${field}:${game[field]}`;
        if (seen.has(key))
          ctx.addIssue({ code: 'custom', path: ['games', index, field], message: `duplicate ${field} ${game[field]}` });
        seen.add(key);
      }
    });
  });
export type HandheldLibrary = z.infer<typeof handheldLibrarySchema>;

/** `release.json` beside each Player zip in the server's Player release directory (HX-20/HX-24 pick the highest). */
export const playerReleaseSchema = z.strictObject({
  v: z.literal(1),
  target: exportTargetSchema,
  version: playerVersionSchema,
  file: z.string().regex(/^ogm-player-[a-z0-9-]+-\d+\.\d+\.\d+\.zip$/u),
  sha256: Sha256Schema,
  sizeBytes: miniPayloadBytes,
  builtAt: IsoTimeSchema,
  sources: z.strictObject({
    quickjsNg: z.string().regex(/^[0-9a-f]{7,40}$/u),
    minimp3: z.string().regex(/^[0-9a-f]{7,40}$/u),
  }),
});
export type PlayerRelease = z.infer<typeof playerReleaseSchema>;

/** POST /api/v1/games/:gameId/exports body. */
export const exportRequestSchema = z.strictObject({
  target: exportTargetSchema,
  mode: exportModeSchema,
  firmware: handheldFirmwareSchema,
  expectedBuildId: StableIdSchema.optional(),
});
export type ExportRequest = z.infer<typeof exportRequestSchema>;

/** One reason an export is refused; HX-18's exportBlockers() returns these. */
export const exportBlockerSchema = z.strictObject({
  kind: z.enum(['rights', 'kind', 'budget', 'target', 'build']),
  reason: z.string().min(1).max(200),
  assetId: z.string().min(1).max(120).optional(),
  pack: z.string().min(1).max(120).optional(),
  license: z.string().min(1).max(120).optional(),
});
export type ExportBlocker = z.infer<typeof exportBlockerSchema>;

/** Machine-readable result of `gm check assets --artifact --export … --json`. */
export const artifactExportRightsSchema = BoundaryVerdict.extend({ blockers: z.array(exportBlockerSchema) }).refine(
  ({ allowed, reasons, blockers }) => blockers.length === reasons.length && allowed === (blockers.length === 0),
  'export rights reasons and blockers must agree with the decision',
);
export type ArtifactExportRights = z.infer<typeof artifactExportRightsSchema>;

const exportModeCompatSchema = z.strictObject({
  allowed: z.boolean(),
  blockers: z.array(exportBlockerSchema),
});

const exportCheckShape = {
  ok: z.boolean(),
  reason: z.string().min(1).optional(),
};

const exportCheckSchema = z.discriminatedUnion('key', [
  z.strictObject({ key: z.literal('kind'), ...exportCheckShape }),
  z.strictObject({
    key: z.literal('size'),
    ...exportCheckShape,
    bytes: z.number().int().nonnegative().optional(),
    limit: z.number().int().positive().optional(),
  }),
  z.strictObject({
    key: z.literal('rights'),
    ...exportCheckShape,
    modes: z.strictObject({ personal: exportModeCompatSchema, shareable: exportModeCompatSchema }),
  }),
]);

/** GET /api/v1/games/:gameId/exports/compat describes checks without creating an export. */
export const exportCompatSchema = z.strictObject({
  target: exportTargetSchema,
  buildId: StableIdSchema,
  compatible: z.boolean(),
  checks: z.array(exportCheckSchema),
  firmwares: z.array(handheldFirmwareSchema),
  defaultFirmware: handheldFirmwareSchema,
  canShare: z.boolean(),
});
export type ExportCompat = z.infer<typeof exportCompatSchema>;

/** 201 for a new export or 200 for a reused shareable zip. */
export const exportResponseSchema = z
  .strictObject({
    exportId: StableIdSchema,
    gameId: gameIdSchema,
    buildId: StableIdSchema,
    ...releaseFields,
    target: exportTargetSchema,
    mode: exportModeSchema,
    firmware: handheldFirmwareSchema,
    playerVersion: playerVersionSchema,
    url: z.union([
      z
        .url()
        .regex(/^https?:\/\//u)
        .meta({ format: 'uri' }),
      z.string().regex(/^\/api\/v1\/games\/[^/?#]+\/exports\/[^/?#]+\/download$/u),
    ]),
    fileName: z
      .string()
      .max(255)
      .regex(/^[A-Za-z0-9][A-Za-z0-9._+-]*\.zip$/u),
    sha256: Sha256Schema,
    sizeBytes: z.number().int().positive(),
    includesPairing: z.boolean(),
    reused: z.boolean(),
    createdAt: IsoTimeSchema,
    expiresAt: IsoTimeSchema,
  })
  .superRefine((response, ctx) => {
    releaseTriplet(response, ctx);
    const downloadPath = `/api/v1${exportsPath(response.gameId, response.exportId)}/download`;
    if (response.url !== downloadPath && !matchesHttpPath(response.url, downloadPath)) {
      ctx.addIssue({ code: 'custom', path: ['url'], message: 'expected the download URL for this export' });
    }
    if (response.includesPairing !== (response.mode === 'personal'))
      ctx.addIssue({
        code: 'custom',
        path: ['includesPairing'],
        message: 'personal exports include pair.json and shareable exports never do',
      });
  });
export type ExportResponse = z.infer<typeof exportResponseSchema>;

/** 409 body; same outer shape as ApiError (api.ts). */
export const exportBlockedSchema = z.strictObject({
  error: z.literal('export_blocked'),
  message: z.string().min(1).max(400),
  details: z.strictObject({ blockers: z.array(exportBlockerSchema).min(1).max(100) }),
});
export type ExportBlocked = z.infer<typeof exportBlockedSchema>;

/** Paths under the API's `/api/v1` prefix, like savesPath(). */
export function exportsPath(gameId: string, exportId?: string): string {
  const base = `/games/${encodeURIComponent(gameId)}/exports`;
  return exportId === undefined ? base : `${base}/${encodeURIComponent(exportId)}`;
}
export function deviceLibraryPath(): string {
  return '/devices/me/library';
}

export const handheldSchemas = {
  'handheld.export-request.v1': exportRequestSchema,
  'handheld.export-response.v1': exportResponseSchema,
  'handheld.export-blocked.v1': exportBlockedSchema,
  'handheld.export-compat.v1': exportCompatSchema,
  'handheld.pak-manifest.v1': ogmPakManifestSchema,
  'handheld.game-stamp.v1': handheldGameStampSchema,
  'handheld.library.v1': handheldLibrarySchema,
  'handheld.player-release.v1': playerReleaseSchema,
} satisfies Record<string, z.ZodType>;
