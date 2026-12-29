import { createHash, randomUUID } from 'node:crypto';
import {
  closeSync,
  constants,
  fstatSync,
  lstatSync,
  mkdirSync,
  openSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { join, resolve } from 'node:path';

import { integrityOf, shortCoreSha } from '@ogm/core-release';

/** One set of packages a game vendors as archives, relative to the folder that holds the game's package.json. */
export type PinKind = {
  name: 'core' | 'instance';
  /** The pin file. The archives sit in `<folder>/<sha12>/`, and nothing else may sit under `folder`. */
  path: string;
  folder: string;
  /** The archives' folder may repeat the pin file under this name. */
  inventory?: string;
};

export type HostPinFile = { path: string; bytes: number; sha256: string; integrity: string };

/** Every file a game vendors for one pin, as this host built it from a commit on the source repository's main. */
export type HostPinRecord = { sha: string; files: HostPinFile[] };

/** A record and its file name: the SHA-256 of its pin file, so one record is one exact package set. */
export type BuiltHostPin = { key: string; record: HostPinRecord };

/** The host's own records are unusable. That is a fault to repair and retry, never a verdict on a game. */
export class HostPinRecordError extends Error {
  override name = 'HostPinRecordError';
}

const sha256 = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');

/** Host-owned, beside the blob grants: no game, game build or pull request can write here. */
export function pinDirectory(kind: PinKind, home: string): string {
  return join(home, '.config', 'ogm', `${kind.name}-pins`);
}

/** The paths a pin occupies in a game. Nothing else may sit in its folder. */
export function isPinPath(kind: PinKind, path: string): boolean {
  return path === kind.path || path === kind.folder || path.startsWith(`${kind.folder}/`);
}

const ARCHIVE = /^[A-Za-z0-9][A-Za-z0-9._-]*\.tgz$/u;

function validRecord(kind: PinKind, value: unknown, key: string): value is HostPinRecord {
  if (typeof value !== 'object' || value === null) return false;
  const { sha, files } = value as Partial<HostPinRecord>;
  if (typeof sha !== 'string' || !/^[0-9a-f]{40}$/u.test(sha) || !Array.isArray(files) || files.length > 64)
    return false;
  const folder = `${kind.folder}/${shortCoreSha(sha)}/`;
  const beside = (name: string) => ARCHIVE.test(name) || (kind.inventory !== undefined && name === kind.inventory);
  const paths = new Set(files.map((file) => file?.path));
  return (
    paths.size === files.length &&
    files.some((file) => file.path === kind.path && file.sha256 === key) &&
    files.every(
      ({ path, bytes, sha256, integrity }) =>
        (path === kind.path || (path.startsWith(folder) && beside(path.slice(folder.length)))) &&
        Number.isSafeInteger(bytes) &&
        bytes > 0 &&
        /^[0-9a-f]{64}$/u.test(sha256) &&
        /^sha512-[A-Za-z0-9+/]{86}==$/u.test(integrity),
    )
  );
}

/** Describe built files by their exact bytes. */
export function hostPinRecord(
  kind: PinKind,
  sha: string,
  built: readonly { path: string; content: string | Uint8Array }[],
): BuiltHostPin {
  const files = built
    .map(({ path, content }) => {
      const bytes = Buffer.from(content);
      return { path, bytes: bytes.length, sha256: sha256(bytes), integrity: integrityOf(bytes) };
    })
    .sort((a, b) => (a.path < b.path ? -1 : 1));
  const key = files.find(({ path }) => path === kind.path)?.sha256 ?? '';
  const record = { sha, files };
  if (!validRecord(kind, record, key))
    throw new Error(`the ${kind.name} build at ${sha} is not a vendored ${kind.name} pin`);
  return { key, record };
}

function assertPrivateDirectory(kind: PinKind, directory: string): void {
  const stat = lstatSync(directory);
  if (
    !stat.isDirectory() ||
    realpathSync(directory) !== resolve(directory) ||
    stat.uid !== process.getuid?.() ||
    (stat.mode & 0o077) !== 0
  )
    throw new HostPinRecordError(`the ${kind.name} pin directory must be private and owned by the host`);
}

/** The host's record for one exact pin file, or null when this host never built it from the source's main. */
export function readPinRecord(kind: PinKind, directory: string, key: string): HostPinRecord | null {
  if (!/^[0-9a-f]{64}$/u.test(key)) return null;
  let fd: number;
  try {
    assertPrivateDirectory(kind, directory);
    fd = openSync(join(directory, `${key}.json`), constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw error;
  }
  try {
    const stat = fstatSync(fd);
    if (
      !stat.isFile() ||
      stat.nlink !== 1 ||
      stat.uid !== process.getuid?.() ||
      (stat.mode & 0o7777) !== 0o600 ||
      stat.size > 100_000
    )
      throw new HostPinRecordError(`a ${kind.name} pin record must be a host-owned file with mode 0600`);
    let record: unknown;
    try {
      record = JSON.parse(readFileSync(fd, 'utf8'));
    } catch {
      throw new HostPinRecordError(`invalid ${kind.name} pin record`);
    }
    if (!validRecord(kind, record, key)) throw new HostPinRecordError(`invalid ${kind.name} pin record`);
    return record;
  } finally {
    closeSync(fd);
  }
}

export function writePinRecord(kind: PinKind, directory: string, { key, record }: BuiltHostPin): void {
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  assertPrivateDirectory(kind, directory);
  const temporary = join(directory, `.${randomUUID()}`);
  try {
    writeFileSync(temporary, `${JSON.stringify(record, null, 2)}\n`, { mode: 0o600, flag: 'wx' });
    renameSync(temporary, join(directory, `${key}.json`));
  } finally {
    rmSync(temporary, { force: true });
  }
}

/** The first way a game's vendored packages differ from the record: a path, a file mode or a byte. */
export function pinProblem(
  kind: PinKind,
  record: HostPinRecord,
  files: readonly { path: string; bytes: number; sha256: string; mode?: string | undefined }[],
): string | undefined {
  const expected = new Map(record.files.map((file) => [file.path, file]));
  const build = `the host build of ${kind.name} ${shortCoreSha(record.sha)}`;
  for (const file of files) {
    const built = expected.get(file.path);
    if (!built) return `${file.path} is not in ${build}`;
    if (file.mode !== '100644') return `${file.path} must be a regular file`;
    if (file.bytes !== built.bytes || file.sha256 !== built.sha256) return `${file.path} does not match ${build}`;
    expected.delete(file.path);
  }
  const [missing] = expected.keys();
  return missing === undefined ? undefined : `${missing} from ${build} is missing`;
}
