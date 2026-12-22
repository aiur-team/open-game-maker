import { hashForPath, type PlanIndex } from './asset-cas.js';

/** Bytes of one file received so far, and its whole size when known. No bytes only means the request is alive. */
export type ReportBytes = (received?: number, size?: number) => void;

/**
 * What has arrived before a game can report anything itself: the frame's own page, then the runtime that opens the game
 * in it, then the bytes of the game's page, scripts and styles. `total` is 0 until the build's file list is in.
 */
export type Opening = { runtime: boolean; loaded: number; total: number };

const CODE = /\.(?:html|css|m?js)$/u;
const REPORT_MS = 100;

/**
 * Until a game's own script runs, only the app sees its files arrive. This counts the page and code against their sizes
 * in the build's plan, so the loading bar can move before the game reports anything itself (#3357).
 */
export function createOpening(onProgress: ((opening: Opening) => void) | undefined) {
  const sizes = new Map<string, number>();
  const received = new Map<string, number>();
  let index: PlanIndex | undefined;
  let next = 0;
  const sum = (values: Iterable<number>) => [...values].reduce((total, bytes) => total + bytes, 0);
  return {
    plan(loaded: PlanIndex) {
      index = loaded;
      for (const [path, hash] of loaded.paths) if (CODE.test(path)) sizes.set(hash, loaded.sizes.get(hash) ?? 0);
    },
    /**
     * What the frame hears of a file on its way. The build's plan has the full size; the `content-length` of a
     * compressed answer is not that. A range may be cut from a whole file fetched for it: then no counts.
     */
    counts({ path, range }: { path: string; range?: string }, bytes: number, size: number) {
      return range ? {} : { received: bytes, size: index?.sizes.get(hashForPath(index, path) ?? '') || size };
    },
    /** Tell the app that bytes arrived, at most ten times a second; `path` has `bytes` of its file so far. */
    report(path: string, bytes = 0) {
      // The frame asks for the page with a query, which names the observer script it wants in it.
      const hash = hashForPath(index ?? null, path.split('?', 1)[0]!);
      const size = hash && sizes.get(hash);
      if (hash && size) received.set(hash, Math.min(size, Math.max(bytes, received.get(hash) ?? 0)));
      const now = Date.now();
      if (now < next) return;
      next = now + REPORT_MS;
      try {
        onProgress?.({ runtime: true, loaded: sum(received.values()), total: sum(sizes.values()) });
      } catch {
        // Progress observers must not change asset delivery.
      }
    },
  };
}
