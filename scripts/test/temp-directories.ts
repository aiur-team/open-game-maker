import { chmodSync, lstatSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const testDirs = new Set<string>();
const suiteDirs = new Set<string>();
let inTest = false;
let testRoot: string | undefined;

export function setTestTempRoot(root: string): void {
  testRoot = root;
}

/** Allocate a temporary directory owned by the current test or suite. */
export function testTempDir(prefix: string): string {
  const dir = mkdtempSync(join(testRoot ?? tmpdir(), prefix));
  (inTest ? testDirs : suiteDirs).add(dir);
  return dir;
}

export function beginTempTest(): void {
  inTest = true;
}

function restoreDirectoryAccess(dir: string): void {
  try {
    const stat = lstatSync(dir);
    if (!stat.isDirectory()) return; // Do not follow symlinks outside the owned fixture.
    if ((stat.mode & 0o700) !== 0o700) chmodSync(dir, stat.mode | 0o700);
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (entry.isDirectory()) restoreDirectoryAccess(join(dir, entry.name));
    }
  } catch (error) {
    // A failed recursive removal may already have removed part of the tree.
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
  }
}

/** Remove an owned fixture even if a timed-out test left a directory read-only. */
export function removeTestTempDir(dir: string): void {
  try {
    rmSync(dir, { recursive: true, force: true });
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code !== 'EACCES' && code !== 'EPERM') throw error;
    restoreDirectoryAccess(dir);
    rmSync(dir, { recursive: true, force: true });
  }
}

function removeDirs(dirs: Set<string>): void {
  const errors: unknown[] = [];
  for (const dir of dirs) {
    try {
      removeTestTempDir(dir);
      dirs.delete(dir);
    } catch (error) {
      errors.push(error);
    }
  }
  if (errors.length) throw new AggregateError(errors, 'Failed to clean temporary test directories');
}

export function endTempTest(): void {
  inTest = false;
  removeDirs(testDirs);
}

export function endTempSuite(): void {
  inTest = false;
  try {
    removeDirs(testDirs);
  } finally {
    removeDirs(suiteDirs);
  }
}
