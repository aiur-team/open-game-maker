import { randomUUID } from 'node:crypto';
import {
  closeSync,
  constants,
  fchmodSync,
  fstatSync,
  fsyncSync,
  lstatSync,
  mkdirSync,
  openSync,
  readSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join, resolve } from 'node:path';

import { ImportRunId } from '@ogm/contracts';

import { CommandError } from '../command.js';
import { tryImportFlock } from './flock.js';
import { ImportBlocked, parseImportRecord, type ImportRecord, type ImportStore } from './flow.js';

const MAX_RECORD_BYTES = 256 * 1024;
const NO_LINK_OR_BLOCK = constants.O_NOFOLLOW | constants.O_NONBLOCK;

function assertPrivateDirectory(directory: string): void {
  const stat = lstatSync(directory);
  if (!stat.isDirectory() || stat.uid !== process.getuid?.() || (stat.mode & 0o077) !== 0) {
    throw new CommandError('import state needs an operator-owned private directory');
  }
}

function privateFile(fd: number) {
  const stat = fstatSync(fd);
  if (!stat.isFile() || stat.nlink !== 1 || stat.uid !== process.getuid?.() || (stat.mode & 0o077) !== 0) {
    throw new CommandError('import state needs operator-owned private files');
  }
  return stat;
}

function syncDirectory(directory: string): void {
  const fd = openSync(directory, constants.O_DIRECTORY | constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
}

function prepareDirectory(directory: string): void {
  const firstCreated = mkdirSync(directory, { recursive: true, mode: 0o700 });
  assertPrivateDirectory(directory);
  if (firstCreated === undefined) return;
  const parent = dirname(resolve(firstCreated));
  for (let path = dirname(directory); ; path = dirname(path)) {
    syncDirectory(path);
    if (path === parent) return;
  }
}

function readRecord(path: string, id: string): ImportRecord {
  const fd = openSync(path, constants.O_RDONLY | NO_LINK_OR_BLOCK);
  try {
    const { size } = privateFile(fd);
    if (size > MAX_RECORD_BYTES) throw new CommandError('import state record exceeds its size limit');
    const buffer = Buffer.alloc(size + 1);
    let length = 0;
    while (length < buffer.length) {
      const bytesRead = readSync(fd, buffer, length, buffer.length - length, null);
      if (bytesRead === 0) break;
      length += bytesRead;
    }
    if (length !== size) throw new CommandError('import state record changed while reading');
    const value: unknown = JSON.parse(buffer.toString('utf8', 0, length));
    const parsed = parseImportRecord(value);
    if (parsed.view.id !== id || parsed.plan.id !== id) throw new CommandError('import state record has the wrong ID');
    return parsed;
  } finally {
    closeSync(fd);
  }
}

function writeRecord(directory: string, path: string, bytes: Buffer): void {
  const temp = join(directory, `.import-${randomUUID()}.tmp`);
  const fd = openSync(temp, constants.O_CREAT | constants.O_EXCL | constants.O_WRONLY, 0o600);
  try {
    try {
      fchmodSync(fd, 0o600);
      writeFileSync(fd, bytes);
      fsyncSync(fd);
    } finally {
      closeSync(fd);
    }
    renameSync(temp, path);
    syncDirectory(directory);
  } finally {
    rmSync(temp, { force: true });
  }
}

/** Durable private records, serialized by a kernel lock that is released when its worker exits. */
export class FileImportStore implements ImportStore {
  private readonly directory: string;

  constructor(directory: string) {
    this.directory = resolve(directory);
  }

  read(id: string): ImportRecord {
    const record = this.find(id);
    if (!record) throw new CommandError('import run does not exist');
    return record;
  }

  find(id: string): ImportRecord | undefined {
    const path = this.path(id, '.json');
    try {
      assertPrivateDirectory(this.directory);
      return readRecord(path, id);
    } catch (error) {
      if (error instanceof CommandError) throw error;
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
      throw new CommandError('cannot read valid import state');
    }
  }

  save(record: ImportRecord): void {
    const path = this.path(record.view.id, '.json');
    const bytes = Buffer.from(`${JSON.stringify(record)}\n`);
    if (bytes.byteLength > MAX_RECORD_BYTES) throw new CommandError('import state record exceeds its size limit');
    try {
      prepareDirectory(this.directory);
      writeRecord(this.directory, path, bytes);
    } catch (error) {
      if (error instanceof CommandError) throw error;
      throw new CommandError('cannot save private import state');
    }
  }

  async lock<T>(id: string, work: () => Promise<T>, initialize = false): Promise<T> {
    const path = this.path(id, '.lock');
    let fd: number;
    try {
      if (initialize) prepareDirectory(this.directory);
      else {
        assertPrivateDirectory(this.directory);
        lstatSync(this.path(id, '.json'));
      }
      fd = openSync(path, constants.O_CREAT | constants.O_RDWR | NO_LINK_OR_BLOCK, 0o600);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') throw new CommandError('import run does not exist');
      throw new CommandError('cannot open private import lock');
    }
    try {
      privateFile(fd);
      let locked: boolean;
      try {
        locked = tryImportFlock(fd);
      } catch {
        throw new CommandError('cannot acquire private import lock');
      }
      if (!locked) throw new ImportBlocked('import_busy');
      return await work();
    } finally {
      closeSync(fd);
    }
  }

  private path(id: string, extension: '.json' | '.lock'): string {
    if (!ImportRunId.safeParse(id).success) throw new CommandError('invalid import run ID');
    return join(this.directory, `${id}${extension}`);
  }
}
