import { existsSync } from 'node:fs';
import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { Worker } from 'node:worker_threads';

const TOPS = ['packs', 'sets', 'inspiration', 'bundles', 'derived', 'previews', 'private/previews'];
/** The card index reads the packs in these. */
const CARD_TOPS = new Set(['packs', 'sets', 'inspiration']);
const THREADS = 4;

type Place = { path: string; folder: boolean; cards: boolean };
export type ScanOrder = {
  /** Every entry of the folders above. A thread takes one at a time. */
  places: Place[];
  taken: Int32Array;
  hashes: ReadonlySet<string>;
  sizes: ReadonlySet<number> | undefined;
};
export type ScanFound = { places: number; files: { path: string; sha256: string }[]; cards: string[] };

async function listPlaces(root: string): Promise<Place[]> {
  const places: Place[] = [];
  for (const top of TOPS) {
    const entries = await readdir(join(root, top), { withFileTypes: true }).catch((error: NodeJS.ErrnoException) => {
      if (error.code === 'ENOENT') return [];
      throw error;
    });
    for (const entry of entries) {
      if (entry.isSymbolicLink()) throw new Error('library contains a symbolic link');
      if (!entry.isDirectory() && !entry.isFile()) throw new Error('library contains an unsupported file');
      places.push({ path: join(root, top, entry.name), folder: entry.isDirectory(), cards: CARD_TOPS.has(top) });
    }
  }
  return places;
}

/**
 * Look at every file in the library: which of an asked size have one of these hashes, and which cards of the card index
 * name one of them, or name a hash manifest. It runs in threads of its own, so the process goes on answering meanwhile.
 */
export async function scanLibrary(
  root: string,
  hashes: ReadonlySet<string>,
  sizes: ReadonlySet<number> | undefined,
): Promise<Omit<ScanFound, 'places'>> {
  const places = await listPlaces(root);
  const order: ScanOrder = { places, taken: new Int32Array(new SharedArrayBuffer(4)), hashes, sizes };
  const local = new URL('./library-scan-worker.js', import.meta.url);
  const compiled = existsSync(local) ? local : new URL('../dist/library-scan-worker.js', import.meta.url);
  const threads = Array.from(
    { length: Math.min(THREADS, places.length) },
    () => new Worker(compiled, { workerData: order, execArgv: [] }),
  );
  try {
    const found = await Promise.all(
      threads.map(
        (thread) =>
          new Promise<ScanFound>((resolve, reject) => {
            thread.once('message', resolve);
            thread.once('error', reject);
            thread.once('exit', (code) => reject(new Error(`library scan stopped early (${code})`)));
          }),
      ),
    );
    // A part of the library must never pass for all of it.
    if (found.reduce((sum, part) => sum + part.places, 0) !== places.length) throw new Error('library scan incomplete');
    return { files: found.flatMap(({ files }) => files), cards: found.flatMap(({ cards }) => cards) };
  } finally {
    await Promise.all(threads.map((thread) => thread.terminate()));
  }
}
