import {
  handheldFirmwareSchema,
  handheldGameStampSchema,
  ogmPakManifestSchema,
  playerVersionSchema,
  type ExportResponse,
  type HandheldFirmware,
} from '@ogm/contracts/handheld';

import { cardDataPath, type CardFile } from './card-files';

const manifestPath = 'OGM/.ogm-sd.json';
const pairingPath = 'OGM/pair.json';
const credentialPath = 'OGM/data/credential.json';
const runtimeCurrent = 'OGM/runtime/current';
const gameCurrent = /^OGM\/games\/[a-z0-9]+(?:-[a-z0-9]+)*\/current$/u;
const gamePayload = /^OGM\/games\/[a-z0-9]+(?:-[a-z0-9]+)*\/([^/]+)\/(.+)$/u;
const runtimePayload = /^OGM\/runtime\/([^/]+)\/.+$/u;
const otherPayload = /^(?:App\/OGM|Apps\/OGM\.pak|Tools\/miyoomini\/OGM\.pak|Roms|Saves)\/.+$/u;
const invalidFatPart = /[^\x20-\x7E]|[:*?"<>|\\]|[. ]$|^(?:CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(?:\.|$)/iu;
const maxImportFileBytes = 8 * 1024 * 1024;
const buildIdSchema = handheldGameStampSchema.shape.buildId;

type Entry = { sha256: string; size: number };
export type SdManifest = { v: 1; fw: HandheldFirmware; files: Record<string, Entry> };
type PickerWindow = Window & {
  showDirectoryPicker?: (options: { id: string; mode: 'readwrite' }) => Promise<FileSystemDirectoryHandle>;
};

type WriteDeps<ImportResult> = {
  fetchFile(path: string): Promise<Blob>;
  importDeviceFolder?(files: CardFile[]): Promise<ImportResult>;
  onProgress?(fraction: number): void;
  signal?: AbortSignal;
};

type Pointer = {
  path: string;
  directory: string;
  blob: Blob;
  next: string;
  previous?: string;
  previousWrite?: Blob;
  pendingWrite?: Blob;
  restoreCurrent?: Blob;
  changed: boolean;
};

export function canWriteCard(): boolean {
  return (
    typeof window !== 'undefined' &&
    window.isSecureContext &&
    typeof (window as PickerWindow).showDirectoryPicker === 'function'
  );
}

export async function pickCard(): Promise<FileSystemDirectoryHandle> {
  const browser = window as PickerWindow;
  if (!browser.showDirectoryPicker) throw new Error('Card picker unavailable');
  return browser.showDirectoryPicker({ id: 'ogm-sd', mode: 'readwrite' });
}

function isMissing(error: unknown) {
  return error instanceof DOMException && (error.name === 'NotFoundError' || error.name === 'TypeMismatchError');
}

async function optionalHandle<T>(request: Promise<T>): Promise<T | undefined> {
  try {
    return await request;
  } catch (error) {
    if (!isMissing(error)) throw error;
  }
}

async function directory(
  root: FileSystemDirectoryHandle,
  path: string,
  create = false,
): Promise<FileSystemDirectoryHandle> {
  let handle = root;
  for (const segment of path.split('/').filter(Boolean)) {
    handle = await handle.getDirectoryHandle(segment, { create });
  }
  return handle;
}

function parentPath(path: string): string {
  return path.slice(0, Math.max(0, path.lastIndexOf('/')));
}

async function fileHandle(root: FileSystemDirectoryHandle, path: string): Promise<FileSystemFileHandle> {
  const parent = await directory(root, parentPath(path));
  return parent.getFileHandle(path.slice(path.lastIndexOf('/') + 1));
}

async function file(root: FileSystemDirectoryHandle, path: string): Promise<File> {
  return (await fileHandle(root, path)).getFile();
}

export async function hasCardFolder(root: FileSystemDirectoryHandle): Promise<boolean> {
  return (await optionalHandle(root.getDirectoryHandle('OGM'))) !== undefined;
}

export async function sniffFirmware(root: FileSystemDirectoryHandle): Promise<HandheldFirmware | undefined> {
  if (await optionalHandle(root.getDirectoryHandle('spruce'))) return 'spruce';
  if (
    (await optionalHandle(root.getDirectoryHandle('.allium'))) ||
    (await optionalHandle(root.getFileHandle('.allium')))
  )
    return 'allium';
  if (await optionalHandle(file(root, '.tmp_update/onionVersion'))) return 'onion';
  if (await optionalHandle(directory(root, '.system/miyoomini'))) return 'minui';
}

function safePart(part: string): boolean {
  return part.length > 0 && part.length <= 255 && !invalidFatPart.test(part);
}

function validExportPath(path: string): boolean {
  return (
    isPointer(path) ||
    otherPayload.test(path) ||
    path === pairingPath ||
    buildIdSchema.safeParse(gamePayload.exec(path)?.[1]).success ||
    playerVersionSchema.safeParse(runtimePayload.exec(path)?.[1]).success
  );
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isEntry(value: unknown): value is Entry {
  return (
    isRecord(value) &&
    typeof value.sha256 === 'string' &&
    /^[a-f0-9]{64}$/u.test(value.sha256) &&
    typeof value.size === 'number' &&
    Number.isSafeInteger(value.size) &&
    value.size >= 0
  );
}

function parseManifest(value: unknown): SdManifest | undefined {
  if (!isRecord(value) || value.v !== 1 || !isRecord(value.files)) return;
  const firmware = handheldFirmwareSchema.safeParse(value.fw);
  if (!firmware.success) return;

  const files: Record<string, Entry> = Object.create(null);
  const filePaths = new Set<string>();
  const directories = new Set<string>();
  for (const [path, entry] of Object.entries(value.files)) {
    const parts = path.split('/');
    if (!parts.every(safePart) || !validExportPath(path) || !isEntry(entry)) return;
    const key = path.toLowerCase();
    if (filePaths.has(key) || directories.has(key)) return;
    filePaths.add(key);
    for (let count = 1; count < parts.length; count++) {
      const prefix = parts.slice(0, count).join('/').toLowerCase();
      if (filePaths.has(prefix)) return;
      directories.add(prefix);
    }
    files[path] = { sha256: entry.sha256, size: entry.size };
  }
  return { v: 1, fw: firmware.data, files };
}

export async function readCardManifest(root: FileSystemDirectoryHandle): Promise<SdManifest | undefined> {
  const existing = await optionalHandle(file(root, manifestPath));
  return parseManifest(await readJson(existing));
}

function isPointer(path: string): boolean {
  return path === runtimeCurrent || gameCurrent.test(path);
}

function sameEntry(left: Entry, right: Entry | undefined): boolean {
  return left.sha256 === right?.sha256 && left.size === right.size;
}

function transferableEntries(manifest: SdManifest | undefined, paired: boolean) {
  return Object.entries(manifest?.files ?? {}).filter(([path]) => !paired || path !== pairingPath);
}

/** Protect existing ROM saves and repair absent or truncated files even when the manifest matches. */
export function planWrite(
  target: SdManifest,
  card: SdManifest | undefined,
  sizes: ReadonlyMap<string, number>,
  paired = false,
): string[] {
  return transferableEntries(target, paired).flatMap(([path, entry]) => {
    if (isPointer(path) || (path.startsWith('Saves/') && sizes.has(path))) return [];
    const installed = card?.fw === target.fw ? card.files[path] : undefined;
    return sameEntry(entry, installed) && sizes.get(path) === entry.size ? [] : [path];
  });
}

// Chromium added throwIfAborted() after the directory picker.
export function checkCardAbort(signal?: AbortSignal): void {
  if (signal?.aborted) throw new DOMException('Card update cancelled', 'AbortError');
}

async function download(path: string, entry: Entry, deps: WriteDeps<unknown>): Promise<Blob> {
  checkCardAbort(deps.signal);
  const blob = await deps.fetchFile(path);
  if (!(await matchesFile(blob, entry))) throw new Error('Card file verification failed');
  return blob;
}

async function matchesFile(blob: Blob, entry: Entry): Promise<boolean> {
  if (blob.size !== entry.size) return false;
  const digest = await crypto.subtle.digest('SHA-256', await blob.arrayBuffer());
  const sha256 = Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
  return sha256 === entry.sha256;
}

async function writeFile(
  root: FileSystemDirectoryHandle,
  path: string,
  blob: Blob,
  signal?: AbortSignal,
): Promise<void> {
  checkCardAbort(signal);
  const parent = await directory(root, parentPath(path), true);
  const name = path.slice(path.lastIndexOf('/') + 1);
  const previous = await optionalHandle(parent.getFileHandle(name));
  const handle = previous ?? (await parent.getFileHandle(name, { create: true }));
  let writer: FileSystemWritableFileStream | undefined;
  try {
    checkCardAbort(signal);
    writer = await handle.createWritable();
    await writer.write(blob);
    checkCardAbort(signal);
    await writer.close();
  } catch (error) {
    await writer?.abort().catch(() => {});
    // Creating a file handle may leave a zero-byte entry before the staged contents are committed.
    if (!previous) {
      try {
        if ((await handle.getFile()).size === 0) await parent.removeEntry(name);
      } catch {
        // Retain the write error when the missing entry or card cannot be cleaned up.
      }
    }
    throw error;
  }
}

async function readPointer(root: FileSystemDirectoryHandle, path: string): Promise<File | undefined> {
  const current = await optionalHandle(file(root, path));
  if (current && current.size <= 257) return current;
}

async function readJson(blob: File | undefined, maxBytes = Infinity): Promise<unknown> {
  if (!blob || blob.size > maxBytes) return;
  try {
    return JSON.parse(await blob.text());
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error;
  }
}

async function matchesInventory(
  root: FileSystemDirectoryHandle,
  folder: string,
  files: Record<string, unknown>,
  signal?: AbortSignal,
): Promise<boolean> {
  for (const [name, entry] of Object.entries(files)) {
    checkCardAbort(signal);
    if (!name.split('/').every(safePart) || !isEntry(entry)) return false;
    const installed = await optionalHandle(file(root, `${folder}/${name}`));
    if (!installed || !(await matchesFile(installed, entry))) return false;
  }
  return true;
}

async function hasGamePayload(root: FileSystemDirectoryHandle, folder: string, buildId: string, signal?: AbortSignal) {
  const slug = parentPath(folder).split('/').at(-1);
  const pakFile = await optionalHandle(file(root, `${folder}/ogmpak.json`));
  const pak = ogmPakManifestSchema.safeParse(await readJson(pakFile, 1024 * 1024));
  if (!pak.success || pak.data.kind !== 'ogm' || pak.data.slug !== slug || !pak.data.files[pak.data.entry]?.size)
    return false;
  const stampFile = await optionalHandle(file(root, `${folder}/game.json`));
  const stamp = handheldGameStampSchema.safeParse(await readJson(stampFile, 4096));
  if (!stamp.success || stamp.data.kind !== 'ogm' || stamp.data.slug !== slug || stamp.data.buildId !== buildId)
    return false;
  return matchesInventory(root, folder, pak.data.files, signal);
}

async function hasRuntimePayload(
  root: FileSystemDirectoryHandle,
  folder: string,
  version: string,
  signal?: AbortSignal,
) {
  const required = ['run.sh', 'bin/ogmrt', 'js/player.js', 'js/host.js'];
  const descriptor = await optionalHandle(file(root, `${folder}/runtime.json`));
  if (descriptor) {
    const metadata = await readJson(descriptor, 1024 * 1024);
    if (!isRecord(metadata) || metadata.v !== 1 || metadata.version !== version || metadata.target !== 'miyoo-mini')
      return false;
    const files = metadata.files;
    if (!isRecord(files) || !required.every((name) => isEntry(files[name]) && files[name].size > 0)) return false;
    return matchesInventory(root, folder, files, signal);
  }
  // Older Player releases use manifest.json instead of a per-file runtime inventory.
  const legacyManifest = await optionalHandle(file(root, `${folder}/manifest.json`));
  if (!legacyManifest?.size) return false;
  for (const name of required) {
    const installed = await optionalHandle(file(root, `${folder}/${name}`));
    if (!installed?.size) return false;
  }
  return true;
}

async function readRuntimeTrial(root: FileSystemDirectoryHandle, current?: string, previous?: string) {
  const pendingFile = await readPointer(root, 'OGM/runtime/pending');
  const [attempts, version] = (await pendingFile?.text())?.split('\n') ?? [];
  const legacy = pendingFile && !version?.trim();
  const pending = legacy && current !== previous ? current : version?.trim();
  const badFile = await optionalHandle(file(root, 'OGM/runtime/bad'));
  const bad = badFile && badFile.size <= 64 * 1024 ? (await badFile.text()).split(/\s+/u) : [];
  // A legacy counter follows `current` unless we bind it to the outgoing runtime before switching.
  const pendingWrite =
    legacy && playerVersionSchema.safeParse(current).success ? new Blob([`${attempts}\n${current}\n`]) : undefined;
  return { pending, unfit: new Set([pending, ...bad]), pendingWrite };
}

async function preparePointer(
  root: FileSystemDirectoryHandle,
  target: SdManifest,
  path: string,
  entry: Entry,
  deps: WriteDeps<unknown>,
): Promise<Pointer> {
  if (entry.size > 257) throw new Error('Invalid card pointer');
  const installed = await readPointer(root, path);
  const unchanged = installed && (await matchesFile(installed, entry));
  const blob = unchanged ? installed : await download(path, entry, deps);
  const next = (await blob.text()).trim();
  const folder = parentPath(path);
  const runtime = path === runtimeCurrent;
  const schema = runtime ? playerVersionSchema : buildIdSchema;
  if (
    !schema.safeParse(next).success ||
    !Object.keys(target.files).some((file) => file.startsWith(`${folder}/${next}/`))
  ) {
    throw new Error('Invalid card pointer');
  }
  const current = unchanged ? next : (await installed?.text())?.trim();
  const previousPointer = await readPointer(root, `${folder}/previous`);
  const previousText = await previousPointer?.text();
  const fallback = previousText?.trim();
  const trial = runtime ? await readRuntimeTrial(root, current, fallback) : undefined;
  const pendingWrite = unchanged ? undefined : trial?.pendingWrite;
  const pointer = { path, directory: folder, blob, next, pendingWrite, changed: !unchanged };
  // The Wi-Fi updater and the versioned trial marker shipped together.
  const supportsTrial = runtime && target.files[`${folder}/${next}/update.sh`];
  for (const previous of [current, fallback]) {
    if (!previous || previous === next || !schema.safeParse(previous).success || trial?.unfit.has(previous)) continue;
    const candidate = `${folder}/${previous}`;
    const intact = runtime
      ? await hasRuntimePayload(root, candidate, previous, deps.signal)
      : await hasGamePayload(root, candidate, previous, deps.signal);
    if (!intact) continue;
    const text = `${previous}\n`;
    const previousWrite = previousText === text ? undefined : new Blob([text]);
    if (supportsTrial && current !== next) {
      // Leave the known-good version selected if the write stops while replacing an active trial.
      const restoreCurrent = current && current === trial?.pending ? new Blob([text]) : undefined;
      return { ...pointer, previous, previousWrite, restoreCurrent, pendingWrite: new Blob([`0\n${next}\n`]) };
    }
    return { ...pointer, previous, previousWrite };
  }
  return pointer;
}

async function prune(
  root: FileSystemDirectoryHandle,
  pointers: readonly Pointer[],
  signal?: AbortSignal,
): Promise<number> {
  let count = 0;
  for (const pointer of pointers) {
    // If the old pointer was lost, keep the existing builds rather than guess which one can roll back.
    const { directory: path, next, previous } = pointer;
    if (!previous) continue;
    const schema = pointer.path === runtimeCurrent ? playerVersionSchema : buildIdSchema;
    const dir = await directory(root, path);
    for await (const [name, child] of dir.entries()) {
      checkCardAbort(signal);
      if (
        child.kind !== 'directory' ||
        name.toLowerCase() === next.toLowerCase() ||
        name.toLowerCase() === previous.toLowerCase() ||
        !schema.safeParse(name).success ||
        (await optionalHandle(child.getFileHandle('.ok')))
      )
        continue;
      await dir.removeEntry(name, { recursive: true });
      count++;
    }
  }
  return count;
}

async function collectCardData(root: FileSystemDirectoryHandle, signal?: AbortSignal): Promise<CardFile[]> {
  const data = await optionalHandle(directory(root, 'OGM/data'));
  if (!data) return [];

  const files: CardFile[] = [];
  async function walk(dir: FileSystemDirectoryHandle, prefix: string, depth: number): Promise<void> {
    for await (const [name, child] of dir.entries()) {
      checkCardAbort(signal);
      const lower = name.toLowerCase();
      if (lower === 'device.key' || lower === 'credential.json') continue;
      const path = `${prefix}/${name}`;
      if (child.kind === 'directory') {
        if (depth < 3) await walk(child, path, depth + 1);
        continue;
      }
      const relative = cardDataPath(path);
      if (!relative) continue;
      const file = await child.getFile();
      if (file.size <= maxImportFileBytes) files.push({ path: relative, file });
    }
  }
  await walk(data, 'OGM/data', 0);
  return files;
}

function updatedInventory(target: SdManifest, card: SdManifest | undefined, paired: boolean): SdManifest {
  const entries = transferableEntries(target, paired);
  const incoming = { ...target, files: Object.fromEntries(entries) };
  if (card?.fw !== target.fw) return incoming;

  const gameRoot = (path: string) => path.split('/').slice(0, 3).join('/').toLowerCase();
  const gameRoots = new Set(entries.filter(([path]) => path.startsWith('OGM/games/')).map(([path]) => gameRoot(path)));
  const hasRuntime = entries.some(([path]) => path.startsWith('OGM/runtime/'));
  const incomingPaths = new Set(entries.map(([path]) => path.toLowerCase()));
  const extra = Object.entries(card.files).filter(([path]) => {
    if (path === pairingPath || incomingPaths.has(path.toLowerCase())) return false;
    if (path.startsWith('OGM/games/')) return !gameRoots.has(gameRoot(path));
    return !hasRuntime || !path.startsWith('OGM/runtime/');
  });
  // A card stamp spans all installed games, while each server export only lists its own files.
  return parseManifest({ ...target, files: Object.fromEntries([...extra, ...entries]) }) ?? incoming;
}

async function performWrite<ImportResult>(
  root: FileSystemDirectoryHandle,
  exp: ExportResponse,
  deps: WriteDeps<ImportResult>,
) {
  const { signal, onProgress } = deps;
  checkCardAbort(signal);
  const targetManifest = await deps.fetchFile(manifestPath);
  const target = parseManifest(JSON.parse(await targetManifest.text()));
  if (!target || target.fw !== exp.firmware) throw new Error('Invalid export manifest');
  const card = await readCardManifest(root);
  // The Player consumes pair.json after storing its credential. A browser update should not reissue that claim.
  const paired = Boolean(
    (target.files[pairingPath] || card?.files[pairingPath]) && (await optionalHandle(fileHandle(root, credentialPath))),
  );
  const entries = transferableEntries(target, paired);

  const sizes = new Map<string, number>();
  const pointers: Pointer[] = [];
  for (const [path, entry] of entries) {
    checkCardAbort(signal);
    if (isPointer(path)) {
      pointers.push(await preparePointer(root, target, path, entry, deps));
    } else if (path.startsWith('Saves/') || (card?.fw === target.fw && sameEntry(entry, card.files[path]))) {
      const existing = await optionalHandle(file(root, path));
      if (!existing) continue;
      const gameFile = gamePayload.exec(path)?.[2];
      const immutable = runtimePayload.test(path) || (gameFile !== undefined && gameFile !== 'game.json');
      // An interrupted update can replace a shared path while its old inventory entry stays on the card.
      if (path.startsWith('Saves/') || immutable || (await matchesFile(existing, entry))) {
        sizes.set(path, existing.size);
      }
    }
  }
  // Publish the Player before any game that may need the new runtime.
  pointers.sort((left, right) => Number(right.path === runtimeCurrent) - Number(left.path === runtimeCurrent));

  const payloads = planWrite(target, card, sizes, paired);
  const inventory = updatedInventory(target, card, paired);
  const inventoryEntries = Object.entries(inventory.files);
  const updated =
    payloads.length > 0 ||
    pointers.some((pointer) => pointer.changed || pointer.previousWrite) ||
    !card ||
    card.fw !== target.fw ||
    transferableEntries(card, paired).length !== inventoryEntries.length ||
    inventoryEntries.some(([path, entry]) => !sameEntry(entry, card.files[path]));
  if (updated) {
    const manifestBlob = new Blob([`${JSON.stringify(inventory, null, 2)}\n`]);
    const total =
      payloads.reduce((sum, path) => sum + target.files[path]!.size, 0) +
      pointers.reduce(
        (sum, pointer) =>
          sum +
          pointer.blob.size +
          (pointer.previousWrite?.size ?? 0) +
          (pointer.pendingWrite?.size ?? 0) +
          (pointer.restoreCurrent?.size ?? 0),
        0,
      ) +
      manifestBlob.size;
    let bytes = 0;
    const write = async (path: string, blob: Blob) => {
      await writeFile(root, path, blob, signal);
      bytes += blob.size;
      onProgress?.(bytes / total);
    };
    onProgress?.(0);
    for (const path of payloads) {
      await write(path, await download(path, target.files[path]!, deps));
    }
    for (const { directory, path, blob, previousWrite, pendingWrite, restoreCurrent } of pointers) {
      if (previousWrite) await write(`${directory}/previous`, previousWrite);
      if (restoreCurrent) await write(path, restoreCurrent);
      if (pendingWrite) await write(`${directory}/pending`, pendingWrite);
      await write(path, blob);
    }
    await write(manifestPath, manifestBlob);
  } else {
    onProgress?.(1);
  }

  let pruned = 0;
  let pruneFailed = false;
  try {
    pruned = await prune(root, pointers, signal);
  } catch {
    checkCardAbort(signal);
    pruneFailed = true;
  }

  let imported: ImportResult | undefined;
  let importFailed = false;
  if (deps.importDeviceFolder) {
    try {
      const files = await collectCardData(root, signal);
      checkCardAbort(signal);
      if (files.length) imported = await deps.importDeviceFolder(files);
    } catch {
      checkCardAbort(signal);
      importFailed = true;
    }
  }
  return { written: payloads.length, pruned, updated, imported, importFailed, pruneFailed };
}

export function writeCard<ImportResult>(
  root: FileSystemDirectoryHandle,
  exp: ExportResponse,
  deps: WriteDeps<ImportResult>,
) {
  const write = () => performWrite(root, exp, deps);
  // Separate app tabs must not make plans from the same old card manifest.
  return typeof navigator !== 'undefined' && navigator.locks
    ? navigator.locks.request('ogm-sd-write', { signal: deps.signal }, write)
    : write();
}
