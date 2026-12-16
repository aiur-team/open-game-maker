import {
  IMPORTED_SAVE_MAX_BYTES,
  isImportedSave,
  isSaveBytes,
  unpackImportedSave,
  type SaveData,
} from '@ogm/contracts/browser';

const MAX_LOCAL_JSON_BYTES = 64 * 1024 * 1024;

export type SaveCopyInfo = { key: string; createdAt: number; saveSchemaVersion?: number };

export function copyInfo(copy: { key: string; createdAt: number; headers?: Record<string, string> }): SaveCopyInfo {
  const saveSchemaVersion = Number(copy.headers?.['x-save-schema']);
  return {
    key: copy.key,
    createdAt: copy.createdAt,
    ...(Number.isSafeInteger(saveSchemaVersion) && saveSchemaVersion >= 0 ? { saveSchemaVersion } : {}),
  };
}

export async function gzipJson(value: unknown): Promise<Uint8Array> {
  const data = (value as SaveData<unknown>).data;
  const source = isSaveBytes(data) ? new Uint8Array(data).buffer : JSON.stringify(value);
  const stream = new Response(source).body!.pipeThrough(new CompressionStream('gzip'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

export async function decodeLocalSave<S>(
  body: Uint8Array,
  headers: Record<string, string> | undefined,
  legacy = false,
): Promise<SaveData<S>> {
  const binary = headers?.['x-save-format'] === 'ogm-imported-v1';
  const maximum = binary || legacy ? IMPORTED_SAVE_MAX_BYTES : MAX_LOCAL_JSON_BYTES;
  const reader = new Response(new Uint8Array(body).buffer)
    .body!.pipeThrough(new DecompressionStream('gzip'))
    .getReader();
  const chunks: Uint8Array[] = [];
  let length = 0;
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    length += value.byteLength;
    if (length > maximum) {
      await reader.cancel();
      throw new Error('local save too large');
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(length);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.length;
  }
  if (binary || (legacy && isImportedSave(bytes))) {
    const bundle = await unpackImportedSave(bytes);
    const schema = headers?.['x-save-schema'];
    if ((schema !== undefined || !legacy) && String(bundle.saveSchemaVersion) !== schema)
      throw new Error('save schema mismatch');
    return { saveSchemaVersion: bundle.saveSchemaVersion, data: bytes as S };
  }
  return decodeLocalSaveJson(bytes);
}

export function decodeJson<S>(bytes: Uint8Array): SaveData<S> {
  return JSON.parse(new TextDecoder().decode(bytes)) as SaveData<S>;
}

function decodeLocalSaveJson<S>(bytes: Uint8Array): SaveData<S> {
  const save = decodeJson<S>(bytes);
  if (!save || !Number.isSafeInteger(save.saveSchemaVersion) || save.saveSchemaVersion < 0 || !('data' in save))
    throw new Error('invalid local save');
  return save;
}

export function sameSave(left: SaveData<unknown>, right: SaveData<unknown>): boolean {
  if (left.saveSchemaVersion !== right.saveSchemaVersion) return false;
  if (isSaveBytes(left.data) || isSaveBytes(right.data)) {
    if (!isSaveBytes(left.data) || !isSaveBytes(right.data) || left.data.byteLength !== right.data.byteLength)
      return false;
    const rightBytes = right.data;
    return left.data.every((value, index) => value === rightBytes[index]);
  }
  return JSON.stringify(left.data) === JSON.stringify(right.data);
}
