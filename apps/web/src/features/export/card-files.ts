import { canonicalize, parseOgmsync, readDataTree } from '@gm/device-sync';

export type CardFile = { path: string; file: File };
export type CardImport = { body: string; name?: string; rejectedRecords: number };
export class CardImportError extends Error {}

const maxImportBytes = 8 * 1024 * 1024;
const tooLarge = 'This card has more than 8 MB of game data. Import it in parts with an .ogmsync file.';
const secretFields = new Set(['seed', 'privateKey', 'secretKey', 'deviceKey', 'deviceToken', 'claimToken']);
const importPath =
  /^(?:(?:[^/]+\/)*OGM\/)?(data\/(?:device\.json|profiles\.json|[^/]+\/scores\.jsonl|[^/]+\/saves\/[^/]+\/(?:auto|[123])\.json(?:\.bak)?))$/u;

export function cardDataPath(path: string): string | undefined {
  if (path.includes('\\') || path.split('/').some((segment) => segment === '.' || segment === '..')) return;
  return importPath.exec(path)?.[1];
}

function isArchive(path: string): boolean {
  return !path.includes('/') && /\.ogmsync$/iu.test(path);
}

function selection(input: File | CardFile): CardFile {
  return 'file' in input ? input : { path: input.webkitRelativePath || input.name, file: input };
}

export function filterCardFiles(files: readonly (File | CardFile)[]): (CardFile & { root: string })[] {
  return files.flatMap((input) => {
    const { path, file } = selection(input);
    const dataRelativePath = cardDataPath(path);
    if (!dataRelativePath) return [];
    return [{ path: dataRelativePath, file, root: path.slice(0, -dataRelativePath.length) }];
  });
}

async function collectEntry(entry: FileSystemEntry, files: CardFile[]): Promise<void> {
  const path = entry.fullPath.slice(1);
  if (entry.isFile && (cardDataPath(path) || isArchive(path))) {
    const file = await new Promise<File>((resolve, reject) => (entry as FileSystemFileEntry).file(resolve, reject));
    files.push({ path, file });
  }
  if (!entry.isDirectory || /(?:^|\/)OGM\/(?!data(?:\/|$))/u.test(path)) return;

  const reader = (entry as FileSystemDirectoryEntry).createReader();
  for (;;) {
    // Browsers can return a directory in multiple batches.
    const children = await new Promise<FileSystemEntry[]>((resolve, reject) => reader.readEntries(resolve, reject));
    if (!children.length) return;
    for (const child of children) await collectEntry(child, files);
  }
}

export async function collectDroppedFiles(dataTransfer: DataTransfer): Promise<CardFile[]> {
  // Capture the entries while the drop event still grants access to the data store.
  const entries = Array.from(dataTransfer.items, (item) => item.webkitGetAsEntry?.()).filter((entry) => entry != null);
  if (!entries.length) return Array.from(dataTransfer.files, selection);

  const files: CardFile[] = [];
  for (const entry of entries) await collectEntry(entry, files);
  return files;
}

function readDeviceName(text: string | undefined): string | undefined {
  if (!text) return;
  // readDataTree already parsed the identity and validated its public header.
  const identity = JSON.parse(text) as { name?: unknown };
  const name = typeof identity.name === 'string' ? identity.name.trim() : '';
  if (name && name.length <= 60) return name;
}

function guardSecrets(raw: unknown): void {
  if (raw === null || typeof raw !== 'object') return;
  const pending = [raw];
  const scoreRun = 'type' in raw && raw.type === 'score' && 'run' in raw ? raw.run : undefined;
  for (let value = pending.pop(); value !== undefined; value = pending.pop()) {
    for (const [key, child] of Object.entries(value)) {
      // Keep the integer run RNG seed accepted by the score contract and the import API.
      if (value === scoreRun && key === 'seed' && Number.isSafeInteger(child)) continue;
      if (secretFields.has(key)) throw new CardImportError('This file contains device credentials.');
      if (child !== null && typeof child === 'object') pending.push(child);
    }
  }
}

export async function readCardImport(inputs: readonly (File | CardFile)[]): Promise<CardImport> {
  const files = inputs.map(selection);
  const cardFiles = filterCardFiles(files);
  const archives = files.filter(({ path }) => isArchive(path));
  if (!cardFiles.length && !archives.length) throw new CardImportError('Choose the OGM folder or an .ogmsync file.');
  if (archives.length > 1 || (archives.length > 0 && cardFiles.length > 0)) {
    throw new CardImportError('Choose one OGM folder or .ogmsync file at a time.');
  }
  const cardRoots = new Set(cardFiles.map(({ root }) => root));
  const cardPaths = new Set(cardFiles.map(({ path }) => path));
  if (cardRoots.size > 1 || cardPaths.size !== cardFiles.length) {
    throw new CardImportError('Choose one OGM folder at a time.');
  }

  const bytes = [...cardFiles, ...archives].reduce((sum, { file }) => sum + file.size, 0);
  if (bytes > maxImportBytes) throw new CardImportError(tooLarge);

  const reads = await Promise.allSettled(cardFiles.map(({ file }) => file.text()));
  const tree = cardFiles.flatMap(({ path }, index) => {
    const read = reads[index];
    return read?.status === 'fulfilled' ? [{ path, text: read.value }] : [];
  });
  const archive = archives[0];
  const parsed = archive ? parseOgmsync(await archive.file.text()) : readDataTree(tree);
  const { header } = parsed;
  if (!header) throw new CardImportError('This import is missing valid device information.');

  const records = parsed.records.filter((record) => record.device === header.device);
  // Preserve newer record versions so the server can store their original payloads.
  const unsupported = parsed.unsupported.map(({ raw }) => raw);
  let rejectedRecords = cardFiles.length - tree.length + parsed.invalid.length + parsed.records.length - records.length;
  guardSecrets(header);
  const lines = [canonicalize(header)];
  for (const record of [...records, ...unsupported]) {
    guardSecrets(record);
    try {
      lines.push(canonicalize(record));
    } catch {
      rejectedRecords += 1;
    }
  }
  const body = `${lines.join('\n')}\n`;
  if (new Blob([body]).size > maxImportBytes) throw new CardImportError(tooLarge);

  return {
    body,
    name: readDeviceName(tree.find(({ path }) => path === 'data/device.json')?.text),
    rejectedRecords,
  };
}
