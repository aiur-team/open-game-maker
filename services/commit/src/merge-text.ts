import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/**
 * Joins two changed states of a file as git does; undefined where it isn't text or both changed the same place, unless
 * `favour` says whose counts there, or that both are to stand there, between git's marks.
 */
export async function mergeText(
  base: string,
  ours: string,
  theirs: string,
  favour?: 'ours' | 'theirs' | 'both',
): Promise<string | undefined> {
  /* A null byte is git's own sign of a binary file, and bytes that aren't UTF-8 would not survive being text. */
  if ([base, ours, theirs].some((text) => text.includes('\0') || text.includes('\uFFFD'))) return undefined;
  const directory = await mkdtemp(join(tmpdir(), 'ogm-merge-'));
  try {
    const names = ['ours', 'base', 'theirs'];
    await Promise.all([ours, base, theirs].map((text, at) => writeFile(join(directory, names[at]!), text)));
    const clean = await new Promise<boolean>((resolve, reject) => {
      execFile(
        'git',
        ['merge-file', '--quiet', ...(favour && favour !== 'both' ? [`--${favour}`] : []), ...names],
        { cwd: directory },
        (error) => {
          if (error === null) return resolve(true);
          /* The number of places that clash; 255 is an error of git itself. */
          if (typeof error.code === 'number' && error.code < 128) return resolve(false);
          reject(new Error('git merge-file failed'));
        },
      );
    });
    return clean || favour === 'both' ? await readFile(join(directory, 'ours'), 'utf8') : undefined;
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}
