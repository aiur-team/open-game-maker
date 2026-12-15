import { z } from 'zod';

/** Maximum decoded bundle, including its manifest. The compressed upload has a separate limit. */
export const IMPORTED_SAVE_MAX_BYTES = 8 * 1024 * 1024;
export const IMPORTED_SAVE_MAX_FILES = 256;
const MAX_MANIFEST_BYTES = 64 * 1024;
const MAGIC = new TextEncoder().encode('OGMSAV01');

const component = z.string().min(1).max(200);
export const ImportedSaveCompatibilitySchema = z.strictObject({
  upstream: component,
  engine: component,
  game: component,
  mods: z.array(component).max(64),
  shim: component,
  format: component,
  namespace: component,
});
export type ImportedSaveCompatibility = z.infer<typeof ImportedSaveCompatibilitySchema>;

export const importedSaveManifestFields = {
  /** The SDK sets this when the game exports or hydrates native saves asynchronously. */
  asyncSaves: z.boolean().optional(),
  /** Exact native-save compatibility facts expected by an imported-game adapter. */
  importedSave: ImportedSaveCompatibilitySchema.optional(),
  /** Explicit predecessors the adapter can migrate to `importedSave`. */
  importedSaveMigratesFrom: z.array(ImportedSaveCompatibilitySchema).max(8).optional(),
};

export function sameImportedSaveCompatibility(a: ImportedSaveCompatibility, b: ImportedSaveCompatibility): boolean {
  return (
    a.namespace === b.namespace &&
    a.upstream === b.upstream &&
    a.engine === b.engine &&
    a.game === b.game &&
    a.shim === b.shim &&
    a.format === b.format &&
    a.mods.length === b.mods.length &&
    a.mods.every((mod, i) => mod === b.mods[i])
  );
}
const pathSchema = z
  .string()
  .min(1)
  .max(512)
  .refine(
    (path) =>
      !/[<>:"\\|?*]/u.test(path) &&
      !Array.from(path).some((character) => character.charCodeAt(0) < 32 || character.charCodeAt(0) === 127) &&
      path
        .split('/')
        .every(
          (part) =>
            part !== '' &&
            part !== '.' &&
            part !== '..' &&
            !/[. ]$/u.test(part) &&
            !/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/iu.test(part),
        ),
  );
const fileHeader = z.strictObject({
  path: pathSchema,
  size: z.number().int().nonnegative().max(IMPORTED_SAVE_MAX_BYTES),
  sha256: z.string().regex(/^[a-f0-9]{64}$/u),
});
const manifestSchema = z.strictObject({
  saveSchemaVersion: z.number().int().nonnegative().safe(),
  compatibility: ImportedSaveCompatibilitySchema,
  files: z.array(fileHeader).max(IMPORTED_SAVE_MAX_FILES),
  sha256: z.string().regex(/^[a-f0-9]{64}$/u),
});

export type ImportedSave = {
  saveSchemaVersion: number;
  compatibility: ImportedSaveCompatibility;
  files: Array<{ path: string; bytes: Uint8Array }>;
};

export function isSaveBytes(value: unknown): value is Uint8Array {
  return ArrayBuffer.isView(value) && Object.prototype.toString.call(value) === '[object Uint8Array]';
}

export function isImportedSave(bytes: Uint8Array): boolean {
  return bytes.length >= MAGIC.length && MAGIC.every((byte, index) => bytes[index] === byte);
}

async function digest(bytes: Uint8Array): Promise<string> {
  const copy = new Uint8Array(bytes);
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', copy));
  return Array.from(hash, (byte) => byte.toString(16).padStart(2, '0')).join('');
}

function assertNoPathConflicts(paths: string[]): void {
  const normalizedPaths = new Set(paths.map((path) => path.normalize('NFC').toLowerCase()));
  if (normalizedPaths.size !== paths.length) throw new Error('duplicate save path');
  for (const path of normalizedPaths) {
    for (let separator = path.indexOf('/'); separator !== -1; separator = path.indexOf('/', separator + 1)) {
      if (normalizedPaths.has(path.slice(0, separator))) throw new Error('save file path is also a directory');
    }
  }
}

/** Captures only the files the adapter explicitly supplies; never include game data or caches. */
export async function packImportedSave(input: ImportedSave): Promise<Uint8Array> {
  const compatibility = ImportedSaveCompatibilitySchema.parse(input.compatibility);
  const saveSchemaVersion = input.saveSchemaVersion;
  if (!Number.isSafeInteger(saveSchemaVersion) || saveSchemaVersion < 0) throw new Error('invalid schema');
  if (input.files.length > IMPORTED_SAVE_MAX_FILES) throw new Error('too many save files');
  let bytesTotal = 0;
  for (const file of input.files) {
    pathSchema.parse(file.path);
    if (!isSaveBytes(file.bytes)) throw new Error('invalid save file');
    bytesTotal += file.bytes.byteLength;
    if (bytesTotal > IMPORTED_SAVE_MAX_BYTES) throw new Error('save too large');
  }
  assertNoPathConflicts(input.files.map((file) => file.path));
  const snapshots = input.files.map((file) => ({ path: file.path, bytes: new Uint8Array(file.bytes) }));
  const files = await Promise.all(
    snapshots.map(async (file) => ({
      path: file.path,
      size: file.bytes.byteLength,
      sha256: await digest(file.bytes),
    })),
  );
  const manifest = { saveSchemaVersion, compatibility, files };
  const manifestDigest = await digest(new TextEncoder().encode(JSON.stringify(manifest)));
  const header = new TextEncoder().encode(JSON.stringify({ ...manifest, sha256: manifestDigest }));
  const length = MAGIC.length + 4 + header.byteLength + bytesTotal;
  if (header.byteLength > MAX_MANIFEST_BYTES || length > IMPORTED_SAVE_MAX_BYTES) throw new Error('save too large');
  const result = new Uint8Array(length);
  result.set(MAGIC);
  new DataView(result.buffer).setUint32(MAGIC.length, header.byteLength);
  result.set(header, MAGIC.length + 4);
  let offset = MAGIC.length + 4 + header.byteLength;
  for (const file of snapshots) {
    result.set(file.bytes, offset);
    offset += file.bytes.byteLength;
  }
  return result;
}

/** Validate the complete bundle and every digest before handing any files to a game. */
export async function unpackImportedSave(bytes: Uint8Array): Promise<ImportedSave> {
  if (!isImportedSave(bytes) || bytes.byteLength > IMPORTED_SAVE_MAX_BYTES || bytes.byteLength < MAGIC.length + 4)
    throw new Error('invalid save bundle');
  const headerSize = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(MAGIC.length);
  const start = MAGIC.length + 4;
  if (headerSize > MAX_MANIFEST_BYTES || start + headerSize > bytes.length) throw new Error('invalid save manifest');
  const manifest = manifestSchema.parse(
    JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(start, start + headerSize))),
  );
  const { sha256, ...content } = manifest;
  if ((await digest(new TextEncoder().encode(JSON.stringify(content)))) !== sha256)
    throw new Error('save manifest digest mismatch');
  assertNoPathConflicts(manifest.files.map((file) => file.path));
  let offset = start + headerSize;
  const files: ImportedSave['files'] = [];
  for (const file of manifest.files) {
    if (offset + file.size > bytes.length) throw new Error('truncated save file');
    const content = new Uint8Array(bytes.subarray(offset, offset + file.size));
    if ((await digest(content)) !== file.sha256) throw new Error('save digest mismatch');
    files.push({ path: file.path, bytes: content });
    offset += file.size;
  }
  if (offset !== bytes.length) throw new Error('trailing save data');
  return { saveSchemaVersion: manifest.saveSchemaVersion, compatibility: manifest.compatibility, files };
}
