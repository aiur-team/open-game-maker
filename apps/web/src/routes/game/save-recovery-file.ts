import { IMPORTED_SAVE_MAX_BYTES, isSaveBytes, unpackImportedSave, type SaveData } from '@ogm/contracts/browser';

const FILE_MAGIC = 'OGMREC01';
const MAX_HEADER_BYTES = 2048;
const encoder = new TextEncoder();
const decoder = new TextDecoder('utf-8', { fatal: true });

type GameScope = { gameId: string; branch: string };

export function exportRecoveryFile(scope: GameScope, save: SaveData<unknown>, createdAt: number): Blob {
  const { data } = save;
  const binary = isSaveBytes(data);
  const payload = binary ? new Uint8Array(data) : encoder.encode(JSON.stringify(data));
  if (payload.byteLength > IMPORTED_SAVE_MAX_BYTES) throw new Error('save copy too large');
  const info = encoder.encode(
    JSON.stringify({
      gameId: scope.gameId,
      branch: scope.branch,
      saveSchemaVersion: save.saveSchemaVersion,
      createdAt,
      binary,
    }),
  );
  if (info.byteLength > MAX_HEADER_BYTES) throw new Error('invalid save copy');
  const header = new Uint8Array(FILE_MAGIC.length + 4);
  header.set(encoder.encode(FILE_MAGIC));
  new DataView(header.buffer).setUint32(FILE_MAGIC.length, info.byteLength);
  return new Blob([header, info, payload], { type: 'application/octet-stream' });
}

export async function readRecoveryFile(
  file: File,
  scope: GameScope,
): Promise<{ save: SaveData<unknown>; createdAt: number }> {
  const start = FILE_MAGIC.length + 4;
  if (file.size <= start || file.size > start + MAX_HEADER_BYTES + IMPORTED_SAVE_MAX_BYTES)
    throw new Error('invalid save copy size');
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (decoder.decode(bytes.subarray(0, FILE_MAGIC.length)) !== FILE_MAGIC) throw new Error('invalid save copy');
  const headerSize = new DataView(bytes.buffer).getUint32(FILE_MAGIC.length);
  if (headerSize > MAX_HEADER_BYTES || start + headerSize >= bytes.length) throw new Error('invalid save copy');
  const info = JSON.parse(decoder.decode(bytes.subarray(start, start + headerSize))) as {
    gameId?: unknown;
    branch?: unknown;
    saveSchemaVersion?: unknown;
    createdAt?: unknown;
    binary?: unknown;
  };
  if (
    info?.gameId !== scope.gameId ||
    info.branch !== scope.branch ||
    typeof info.saveSchemaVersion !== 'number' ||
    !Number.isSafeInteger(info.saveSchemaVersion) ||
    info.saveSchemaVersion < 0 ||
    typeof info.createdAt !== 'number' ||
    !Number.isFinite(new Date(info.createdAt).getTime()) ||
    typeof info.binary !== 'boolean'
  )
    throw new Error('invalid save copy');
  const payload = bytes.slice(start + headerSize);
  if (payload.byteLength > IMPORTED_SAVE_MAX_BYTES) throw new Error('save copy too large');
  const data: unknown = info.binary ? payload : JSON.parse(decoder.decode(payload));
  if (info.binary && (await unpackImportedSave(payload)).saveSchemaVersion !== info.saveSchemaVersion)
    throw new Error('save schema mismatch');
  return { save: { saveSchemaVersion: info.saveSchemaVersion, data }, createdAt: info.createdAt };
}
