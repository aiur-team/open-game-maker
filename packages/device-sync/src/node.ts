import { randomBytes } from 'node:crypto';
import {
  closeSync,
  fsyncSync,
  lstatSync,
  mkdirSync,
  openSync,
  readFileSync,
  readdirSync,
  realpathSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';

import { type DevicePlatform } from './platform.js';

function missing(error: unknown): boolean {
  const { code } = error as NodeJS.ErrnoException;
  return code === 'ENOENT' || code === 'ENOTDIR';
}

function writeSynced(file: number, text: string): void {
  try {
    writeFileSync(file, text, 'utf8');
    fsyncSync(file);
  } finally {
    closeSync(file);
  }
}

function syncDirectory(path: string): void {
  const directory = openSync(path, 'r');
  try {
    fsyncSync(directory);
  } finally {
    closeSync(directory);
  }
}

/** Node adapter for the same device tree, with durable writes and local path containment. */
export function nodePlatform(directory: string): DevicePlatform {
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  const root = realpathSync(directory);

  function checked(path: string): string {
    const target = resolve(root, path);
    const remainder = relative(root, target);
    if (remainder === '..' || remainder.startsWith(`..${sep}`) || isAbsolute(remainder)) {
      throw new TypeError('Device file path is outside its root');
    }
    let current = root;
    for (const part of remainder.split(sep)) {
      current = join(current, part);
      if (lstatSync(current, { throwIfNoEntry: false })?.isSymbolicLink()) {
        throw new TypeError('Device file path contains a symbolic link');
      }
    }
    return target;
  }

  return {
    root,
    random: (count) => new Uint8Array(randomBytes(count)),
    now: () => new Date(),
    clockTrusted: () => false,
    fs: {
      readText(path) {
        try {
          return readFileSync(checked(path), 'utf8');
        } catch (error) {
          if (missing(error)) return null;
          throw error;
        }
      },
      writeAtomic(path, text, options) {
        const target = checked(path);
        const parent = dirname(target);
        const temporary = join(parent, `.device-sync-${randomBytes(8).toString('hex')}.tmp`);
        const file = openSync(temporary, 'wx', 0o600);
        try {
          writeSynced(file, text);
          if (options?.backup && lstatSync(target, { throwIfNoEntry: false })) {
            renameSync(target, checked(`${target}.bak`));
          }
          renameSync(temporary, target);
          syncDirectory(parent);
        } finally {
          rmSync(temporary, { force: true });
        }
      },
      appendText(path, text) {
        const target = checked(path);
        writeSynced(openSync(target, 'a', 0o600), text);
        syncDirectory(dirname(target));
      },
      list(path) {
        try {
          return readdirSync(checked(path)).sort();
        } catch (error) {
          if (missing(error)) return [];
          throw error;
        }
      },
      mkdirp(path) {
        mkdirSync(checked(path), { recursive: true, mode: 0o700 });
      },
      rename(from, to) {
        const source = checked(from);
        const target = checked(to);
        renameSync(source, target);
        syncDirectory(dirname(target));
        if (dirname(source) !== dirname(target)) syncDirectory(dirname(source));
      },
      remove(path) {
        const target = checked(path);
        rmSync(target, { force: true });
        if (lstatSync(dirname(target), { throwIfNoEntry: false })) syncDirectory(dirname(target));
      },
    },
  };
}
