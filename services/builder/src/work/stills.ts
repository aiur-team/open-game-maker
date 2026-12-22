import { constants } from 'node:fs';
import { open, readdir, readlink, realpath } from 'node:fs/promises';
import { basename, join } from 'node:path';

import type { WorkRunner, WorkStill } from '@ogm/contracts';

import { plainWords } from './run-log-words.js';
import { ticketFolders } from './run-log.js';

/**
 * The stills workers save while they work, in the launcher's folder for the ticket (`<kind>-<issue>/stills/`), beside
 * the run logs, so they outlive a run. Each is `<name>.png|jpg|webp` plus `<name>.json` with `capturedAt` and `lane`,
 * written last. A still without both facts is skipped: nothing here is guessed from file times.
 * `docs/ops/worker-stills.md` is the worker's side of this.
 */

export const MAX_STILL_BYTES = 25 * 1024 * 1024;
const MAX_FACTS_BYTES = 4 * 1024;
const MAX_LANE = 60;
// A worker's clock may run a little ahead of this host's; a time further off is not a capture time.
const CLOCK_SKEW_MS = 5 * 60_000;
const NAME = '[A-Za-z0-9_-]{1,80}';
const FACTS = new RegExp(`^(${NAME})\\.json$`, 'u');
const IMAGE = new RegExp(`^(${NAME})\\.(?:png|jpe?g|webp)$`, 'u');
const ID = new RegExp(`^([a-z0-9]+-\\d+)\\.(${NAME})$`, 'u');
const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:\d{2})$/u;

// The names and bytes are a worker's data: read only regular files that sit in the stills folder itself, and check the
// opened descriptor too, so neither a symlink nor a hard link can publish another file from the host.
async function readStillFile(directory: string, name: string, limit: number): Promise<Buffer> {
  const handle = await open(join(directory, name), constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const info = await handle.stat();
    const actual = await readlink(`/proc/self/fd/${handle.fd}`);
    if (actual !== join(directory, name) || !info.isFile() || info.nlink !== 1 || info.size > limit)
      throw new Error('invalid still file');
    return await handle.readFile();
  } finally {
    await handle.close();
  }
}

// The folder's real path, or undefined when there is none or `stills` is itself a link elsewhere.
async function stillsDirectory(folder: string): Promise<string | undefined> {
  const directory = join(await realpath(folder), 'stills');
  const actual = await realpath(directory).catch(() => undefined);
  return actual === directory ? directory : undefined;
}

function facts(bytes: Buffer, now: number): { at: string; lane: string } | undefined {
  const value = JSON.parse(bytes.toString('utf8')) as { capturedAt?: unknown; lane?: unknown } | null;
  if (typeof value?.capturedAt !== 'string' || typeof value.lane !== 'string' || !ISO.test(value.capturedAt)) return;
  const at = Date.parse(value.capturedAt);
  const lane = plainWords(value.lane).replace(/\s+/gu, ' ').trim();
  if (!Number.isFinite(at) || at > now + CLOCK_SKEW_MS || !lane || lane.length > MAX_LANE) return;
  return { at: new Date(at).toISOString(), lane };
}

export function createStillReader(
  dir: string,
  now: () => number = Date.now,
): Required<Pick<WorkRunner, 'stills' | 'stillImage'>> {
  return {
    async stills(ref) {
      const found: WorkStill[] = [];
      for (const { folder } of await ticketFolders(dir, ref)) {
        const directory = await stillsDirectory(folder);
        if (!directory) continue;
        const names = await readdir(directory);
        const images = new Set(names.flatMap((name) => IMAGE.exec(name)?.[1] ?? []));
        for (const name of names) {
          const stem = FACTS.exec(name)?.[1];
          if (!stem || !images.has(stem)) continue;
          // One malformed or half-written still never hides the others.
          const read = await readStillFile(directory, name, MAX_FACTS_BYTES)
            .then((bytes) => facts(bytes, now()))
            .catch(() => undefined);
          if (read) found.push({ id: `${basename(folder)}.${stem}`, ...read });
        }
      }
      return found.sort((a, b) => b.at.localeCompare(a.at) || b.id.localeCompare(a.id));
    },

    async stillImage(ref, id) {
      const [, folderName, stem] = ID.exec(id) ?? [];
      const owned = (await ticketFolders(dir, ref)).find(({ folder }) => basename(folder) === folderName);
      const directory = owned && (await stillsDirectory(owned.folder));
      if (!directory) throw new Error('still not found');
      const file = (await readdir(directory)).sort().find((name) => IMAGE.exec(name)?.[1] === stem);
      if (!file) throw new Error('still not found');
      return readStillFile(directory, file, MAX_STILL_BYTES);
    },
  };
}
