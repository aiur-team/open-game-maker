import {
  isImportedSave,
  isSaveBytes,
  sameImportedSaveCompatibility,
  unpackImportedSave,
  type ImportedSaveCompatibility,
  type SaveData,
} from '@ogm/contracts/browser';

export async function validateImportedSave(
  bytes: Uint8Array,
  schema: number,
  expectedCompatibility?: ImportedSaveCompatibility,
): Promise<void> {
  if (!isImportedSave(bytes)) throw new Error('invalid imported save');
  const imported = await unpackImportedSave(bytes);
  if (imported.saveSchemaVersion !== schema) throw new Error('save schema mismatch');
  if (expectedCompatibility && !sameImportedSaveCompatibility(imported.compatibility, expectedCompatibility)) {
    throw new Error('imported save incompatible');
  }
}

export async function gzipJson(value: unknown): Promise<Uint8Array> {
  const data = (value as SaveData<unknown>).data;
  const source = isSaveBytes(data) ? new Uint8Array(data).buffer : JSON.stringify(value);
  const stream = new Response(source).body!.pipeThrough(new CompressionStream('gzip'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

export function decodeJson<S>(bytes: Uint8Array): SaveData<S> {
  return JSON.parse(new TextDecoder().decode(bytes)) as SaveData<S>;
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
