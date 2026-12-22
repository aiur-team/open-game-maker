import { hashForPath, type PlanIndex } from './asset-cas.js';

/**
 * What is known of a file on its way: its bytes so far, and its whole size where that is known. `true` stands for bytes
 * that several files share, and nothing at all means only that the request is alive.
 */
export type ReportBytes = (received?: number | boolean, size?: number) => void;

/**
 * Before a game can report anything itself, the runtime that opens it has to arrive, then its own page and code. The app
 * hears of both as one number from 0 to 1, which the runtime fills up to here.
 */
export const RUNTIME_SHARE = 0.4;

const CODE = /\.(?:html|css|m?js)$/u;
const REPORT_MS = 100;

/**
 * Until a game's own script runs, only the app sees its files arrive. This counts the page and code against their sizes
 * in the build's plan, so the loading bar can move before the game reports anything itself (#3357).
 */
export function createOpening(onProgress: ((opening: number) => void) | undefined) {
  const sizes = new Map<string, number>();
  const arrived = new Map<string, number>();
  let index: PlanIndex | undefined;
  let next = 0;
  const sum = (files: Map<string, number>) => [...files.values()].reduce((total, bytes) => total + bytes, 0);
  return {
    plan(loaded: PlanIndex) {
      if (index === loaded) return;
      index = loaded;
      for (const [path, hash] of loaded.paths) if (CODE.test(path)) sizes.set(hash, loaded.sizes.get(hash) ?? 0);
    },
    /**
     * What the frame hears of a file on its way. The build's plan has the full size; the `content-length` of a
     * compressed answer is not that. No counts for a range, which may be cut from a whole file fetched for it.
     */
    counts({ path, range }: { path: string; range?: string }, received: number | boolean, size: number) {
      if (range || typeof received === 'boolean') return {};
      return { received, size: index?.sizes.get(hashForPath(index, path) ?? '') || size };
    },
    /** Tell the app that bytes arrived, at most ten times a second. */
    report(path: string, received: number | boolean = 0) {
      // The frame asks for the page with a query, which names the observer script it wants in it.
      const hash = hashForPath(index ?? null, path.split('?', 1)[0]!);
      const size = hash && sizes.get(hash);
      if (hash && size && typeof received === 'number')
        arrived.set(hash, Math.min(size, Math.max(received, arrived.get(hash) ?? 0)));
      const now = Date.now();
      if (now < next) return;
      next = now + REPORT_MS;
      try {
        onProgress?.(RUNTIME_SHARE + ((1 - RUNTIME_SHARE) * sum(arrived)) / (sum(sizes) || 1));
      } catch {
        // Progress observers must not change asset delivery.
      }
    },
  };
}
