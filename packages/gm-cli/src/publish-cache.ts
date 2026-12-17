import { cpSync, lstatSync, mkdirSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';

/** Copy directories and regular files only; never follow links left by a build. */
export function copyRegularTree(from: string, to: string): void {
  let info;
  try {
    info = lstatSync(from);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return;
    throw error;
  }
  if (info.isSymbolicLink()) return;
  if (info.isDirectory()) {
    mkdirSync(to, { recursive: true });
    for (const name of readdirSync(from)) copyRegularTree(join(from, name), join(to, name));
  } else if (info.isFile()) {
    mkdirSync(dirname(to), { recursive: true });
    cpSync(from, to);
  }
}
