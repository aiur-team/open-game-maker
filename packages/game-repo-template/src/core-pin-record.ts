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

/** The pin file of a vendored core, relative to the folder that holds the game's package.json. */
export const CORE_PIN_PATH = 'vendor/core.json';

export type CorePinFile = { path: string; bytes: number; sha256: string; integrity: string };

/** Every file a game vendors for one core pin, as this host built it from a commit on core main. */
export type CorePinRecord = { sha: string; files: CorePinFile[] };

/** A record and its file name: the SHA-256 of its pin file, so one record is one exact package set. */
export type BuiltCorePin = { key: string; record: CorePinRecord };

/** The host's own records are unusable. That is a fault to repair and retry, never a verdict on a game. */
export class CorePinRecordError extends Error {
  override name = 'CorePinRecordError';
}

const sha256 = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');

/** Host-owned, beside the blob grants: no game, game build or pull request can write here. */
export function corePinDirectory(home: string): string {
  return join(home, '.config', 'ogm', 'core-pins');
}

/** The paths a pin occupies in a game. Nothing else may sit under `vendor/core`. */
export function isCorePinPath(path: string): boolean {
  return path === CORE_PIN_PATH || path === 'vendor/core' || path.startsWith('vendor/core/');
}

function validRecord(value: unknown, key: string): value is CorePinRecord {
  if (typeof value !== 'object' || value === null) return false;
  const { sha, files } = value as Partial<CorePinRecord>;
  if (typeof sha !== 'string' || !/^[0-9a-f]{40}$/u.test(sha) || !Array.isArray(files) || files.length > 64)
    return false;
  const folder = `vendor/core/${shortCoreSha(sha)}/`;
  const paths = new Set(files.map((file) => file?.path));
  return (
    paths.size === files.length &&
    files.some((file) => file.path === CORE_PIN_PATH && file.sha256 === key) &&
    files.every(
      ({ path, bytes, sha256, integrity }) =>
        (path === CORE_PIN_PATH ||
          (path.startsWith(folder) &&
            /^(?:core\.json|[A-Za-z0-9][A-Za-z0-9._-]*\.tgz)$/u.test(path.slice(folder.length)))) &&
        Number.isSafeInteger(bytes) &&
        bytes > 0 &&
        /^[0-9a-f]{64}$/u.test(sha256) &&
        /^sha512-[A-Za-z0-9+/]{86}==$/u.test(integrity),
    )
  );
}

/** Describe built files by their exact bytes. */
export function corePinRecord(
  sha: string,
  built: readonly { path: string; content: string | Uint8Array }[],
): BuiltCorePin {
  const files = built
    .map(({ path, content }) => {
      const bytes = Buffer.from(content);
      return { path, bytes: bytes.length, sha256: sha256(bytes), integrity: integrityOf(bytes) };
    })
    .sort((a, b) => (a.path < b.path ? -1 : 1));
  const key = files.find(({ path }) => path === CORE_PIN_PATH)?.sha256 ?? '';
  const record = { sha, files };
  if (!validRecord(record, key)) throw new Error(`the core build at ${sha} is not a vendored core pin`);
  return { key, record };
}

function assertPrivateDirectory(directory: string): void {
  const stat = lstatSync(directory);
  if (
    !stat.isDirectory() ||
    realpathSync(directory) !== resolve(directory) ||
    stat.uid !== process.getuid?.() ||
    (stat.mode & 0o077) !== 0
  )
    throw new CorePinRecordError('the core pin directory must be private and owned by the host');
}

/** The host's record for one exact pin file, or null when this host never built it from core main. */
export function readCorePinRecord(directory: string, key: string): CorePinRecord | null {
  if (!/^[0-9a-f]{64}$/u.test(key)) return null;
  let fd: number;
  try {
    assertPrivateDirectory(directory);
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
      throw new CorePinRecordError('a core pin record must be a host-owned file with mode 0600');
    let record: unknown;
    try {
      record = JSON.parse(readFileSync(fd, 'utf8'));
    } catch {
      throw new CorePinRecordError('invalid core pin record');
    }
    if (!validRecord(record, key)) throw new CorePinRecordError('invalid core pin record');
    return record;
  } finally {
    closeSync(fd);
  }
}

export function writeCorePinRecord(directory: string, { key, record }: BuiltCorePin): void {
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  assertPrivateDirectory(directory);
  const temporary = join(directory, `.${randomUUID()}`);
  try {
    writeFileSync(temporary, `${JSON.stringify(record, null, 2)}\n`, { mode: 0o600, flag: 'wx' });
    renameSync(temporary, join(directory, `${key}.json`));
  } finally {
    rmSync(temporary, { force: true });
  }
}

/** The first way a game's vendored core differs from the record: a path, a file mode or a byte. */
export function corePinProblem(
  record: CorePinRecord,
  files: readonly { path: string; bytes: number; sha256: string; mode?: string | undefined }[],
): string | undefined {
  const expected = new Map(record.files.map((file) => [file.path, file]));
  const build = `the host build of core ${shortCoreSha(record.sha)}`;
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
