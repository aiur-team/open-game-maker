/* eslint-disable no-control-regex -- these patterns deliberately reject control characters. */
import { z } from 'zod';

/** Metadata only. An engine's declaration is not authority to access a player's files. */
const packId = z
  .string()
  .min(1)
  .max(64)
  .regex(/^[a-z0-9][a-z0-9_-]*$/u);

// WORKERFS and its directory cache use ordinary objects. Reject inherited property names (and `prototype`) as
// complete path segments, even in a differently-cased input from a case-insensitive file system. Build an explicit
// case-insensitive pattern so the same restriction is present in the emitted JSON Schema.
const workerFsReservedNames = [
  '__proto__',
  '__definegetter__',
  '__definesetter__',
  '__lookupgetter__',
  '__lookupsetter__',
  'constructor',
  'hasownproperty',
  'isprototypeof',
  'propertyisenumerable',
  'prototype',
  'tolocalestring',
  'tostring',
  'valueof',
];
const workerFsReservedSegments = workerFsReservedNames
  .map((name) => name.replace(/[a-z]/gu, (character) => `[${character}${character.toUpperCase()}]`))
  .join('|');
const safeRelativeSegments = new RegExp(`^(?!(?:[^/]+/)*(?:${workerFsReservedSegments})(?:/|$))`, 'u');
const safeMountSegments = new RegExp(`^/(?!(?:[^/]+/)*(?:${workerFsReservedSegments})(?:/|$))`, 'u');
const wellFormedUnicode = /^(?:[^\ud800-\udfff]|[\ud800-\udbff][\udc00-\udfff])*$/u;
// JSON Schema counts Unicode scalars. This rejects 256-character segments there; the runtime check below also
// counts UTF-16 code units, like OPFS and the worker helper, for supplementary characters.
const componentLengthLimit = /^(?!(?:[^/]*\/)*[^/]{256})/u;
const reservedNames = new Set(workerFsReservedNames);
const safeComponents = (path: string) =>
  path.split('/').every((part) => {
    const canonical = part.normalize('NFC').toLowerCase().normalize('NFC');
    return part !== '.' && part !== '..' && part.length <= 255 && !reservedNames.has(canonical);
  });

/** Relative file names within a pack, never filesystem or URL paths outside it. */
export const ownedDataPathSchema = z
  .string()
  .min(1)
  .max(256)
  .regex(
    /^(?!\.{1,2}(?:\/|$))(?![\s\S]*\/\.{1,2}(?:\/|$))[^/\\\u0000-\u001f\u007f]+(?:\/[^/\\\u0000-\u001f\u007f]+)*$/u,
  )
  .regex(safeRelativeSegments)
  .regex(wellFormedUnicode)
  .regex(componentLengthLimit)
  .refine(safeComponents, 'Invalid path segment');
const mountPath = z
  .string()
  .min(2)
  .max(256)
  .regex(
    /^\/(?!(?:[dD][eE][vV]|[pP][rR][oO][cC]|[sS][yY][sS]|[tT][mM][pP]|[hH][oO][mM][eE]|[pP][eE][rR][sS][iI][sS][tT][eE][nN][tT])(?:\/|$))(?!\.{1,2}(?:\/|$))(?![\s\S]*\/\.{1,2}(?:\/|$))[^/\\\u0000-\u001f\u007f]+(?:\/[^/\\\u0000-\u001f\u007f]+)*$/u,
  )
  .regex(safeMountSegments)
  .regex(wellFormedUnicode)
  .regex(componentLengthLimit)
  .refine(safeComponents, 'Invalid mount segment');

const edition = z.strictObject({
  id: packId,
  /** SHA-256 of declared marker files; no original file content is in this declaration. */
  sha256: z
    .record(ownedDataPathSchema, z.string().regex(/^[a-f0-9]{64}$/u))
    .meta({ minProperties: 1, maxProperties: 32 }),
});

/** A game may request a pack, but a trusted host must decide which build is allowed to receive it. */
export const ownedDataSchema = z
  .strictObject({
    id: packId,
    title: z
      .string()
      .min(1)
      .max(80)
      .regex(/^[^\u0000-\u001f\u007f]+$/u),
    accepts: z
      .array(z.enum(['zip', 'folder', 'files']))
      .min(1)
      .max(3)
      .meta({ uniqueItems: true }),
    detect: z
      .array(z.strictObject({ path: ownedDataPathSchema }))
      .min(1)
      .max(32)
      .meta({ uniqueItems: true }),
    editions: z.array(edition).min(1).max(16).optional(),
    /** Where the engine's adapter will expose the data read-only, separate from save paths. */
    mount: mountPath,
  })
  .superRefine((value, ctx) => {
    const unique = (items: readonly string[]) => new Set(items).size === items.length;
    const markerPaths = value.detect.map(({ path }) => path);
    const canonical = (path: string) => path.normalize('NFC').toLowerCase().normalize('NFC');
    const markerNames = new Set(markerPaths.map(canonical));
    const directories = new Map<string, string>();
    let conflictingMarkers = false;
    for (const path of markerPaths) {
      const parts = path.split('/');
      for (let index = 1; index < parts.length; index += 1) {
        const parent = parts.slice(0, index).join('/');
        const key = canonical(parent);
        if (markerNames.has(key) || (directories.has(key) && directories.get(key) !== parent))
          conflictingMarkers = true;
        directories.set(key, parent);
      }
    }
    if (!unique(value.accepts)) ctx.addIssue({ code: 'custom', path: ['accepts'], message: 'Duplicate input type' });
    if (!unique(markerPaths.map((path) => path.normalize('NFC').toLowerCase().normalize('NFC'))))
      ctx.addIssue({ code: 'custom', path: ['detect'], message: 'Duplicate marker path' });
    if (conflictingMarkers) ctx.addIssue({ code: 'custom', path: ['detect'], message: 'Conflicting marker paths' });
    const editions = value.editions ?? [];
    if (!unique(editions.map(({ id }) => id)))
      ctx.addIssue({ code: 'custom', path: ['editions'], message: 'Duplicate edition id' });
    for (const [index, current] of editions.entries()) {
      const paths = Object.keys(current.sha256);
      if (paths.length === 0 || paths.length > 32 || paths.some((path) => !markerPaths.includes(path))) {
        ctx.addIssue({
          code: 'custom',
          path: ['editions', index, 'sha256'],
          message: 'Edition hashes must name declared marker paths',
        });
      }
      for (const other of editions.slice(0, index)) {
        // Two editions are distinguishable only if they disagree on at least one shared marker.
        if (!paths.some((path) => Object.hasOwn(other.sha256, path) && current.sha256[path] !== other.sha256[path]))
          ctx.addIssue({ code: 'custom', path: ['editions', index], message: 'Ambiguous edition markers' });
      }
    }
  });

export type OwnedDataDeclaration = z.infer<typeof ownedDataSchema>;

export interface OwnedDataFile {
  path: string;
  blob: Blob;
}

/** Host capability that keeps gameplay images out of save messages before they reach the transport. */
export const OWNED_DATA_PLAY = 'owned-data.play';

/**
 * Sent beside OWNED_DATA_PLAY to every game that is not private: it still keeps no frames (#4335), but a bug report may
 * ask it for one picture (#3977). Private play never gets it.
 */
export const REPORT_PICTURE = 'report.picture';

/** Private structured-clone messages. This protocol never uses the JSON game bridge. */
export const OWNED_DATA_REQUEST = 'ogm.owned-data.request.v1';
export const OWNED_DATA_RESULT = 'ogm.owned-data.result.v1';
export type OwnedDataResult =
  { type: typeof OWNED_DATA_RESULT; files: OwnedDataFile[] } | { type: typeof OWNED_DATA_RESULT; files?: undefined };
