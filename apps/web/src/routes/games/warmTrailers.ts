import { createContext, useContext, useEffect, type RefObject } from 'react';

import { stopOtherTrailers, stopTrailers } from './trailerVideo';
import type { GameSummary } from './types';

/** The index at the front of the file and about two seconds of picture: enough to start at once. */
const FIRST_PART = 'bytes=0-1048575';
/** Only an address from the games Worker: one from the host changes with each build, and its line is slow. */
const KEPT = /^https?:\/\/[^/]+\/card\/[0-9a-f]{64}\./u;
const warmed = new Set<string>();

function slowConnection(): boolean {
  const { connection } = navigator as Navigator & { connection?: { saveData?: boolean; effectiveType?: string } };
  return Boolean(connection?.saveData) || /^(?:slow-2g|2g|3g)$/u.test(connection?.effectiveType ?? '');
}

/** Resolves when every picture under `root` that loads at once is there, or failed. */
async function picturesSettled(root: HTMLElement, signal: AbortSignal): Promise<void> {
  const waiting = [...root.querySelectorAll('img')].filter((image) => image.loading !== 'lazy' && !image.complete);
  await Promise.all(
    waiting.map(
      (image) =>
        new Promise<void>((resolve) => {
          for (const event of ['load', 'error']) image.addEventListener(event, () => resolve(), { once: true, signal });
          signal.addEventListener('abort', () => resolve(), { once: true });
        }),
    ),
  );
}

export async function warmTrailers(urls: readonly string[], signal: AbortSignal): Promise<void> {
  for (const url of urls) {
    if (signal.aborted || slowConnection()) return;
    if (warmed.has(url) || !KEPT.test(url)) continue;
    try {
      const init = { headers: { range: FIRST_PART }, credentials: 'same-origin', priority: 'low', signal } as const;
      const response = await fetch(url, init);
      await response.arrayBuffer();
      if (response.ok) warmed.add(url);
    } catch {
      // Without a connection, or stopped: the trailer loads when it is opened.
    }
  }
}

/** One trailer after the other, in the list's order, once the pictures are there. Stops when the screen goes. */
export function useWarmTrailers(root: RefObject<HTMLElement | null>, games: readonly GameSummary[], on = true): void {
  const urls = games.flatMap(({ trailerUrl }) => (trailerUrl ? [trailerUrl] : [])).join(' ');
  useEffect(() => {
    if (!on || !urls || !root.current) return;
    const stop = new AbortController();
    void picturesSettled(root.current, stop.signal).then(() => warmTrailers(urls.split(' '), stop.signal));
    return () => stop.abort();
  }, [on, root, urls]);
}

/** Called once the list's first pictures are there, so the line is free: what Play and Edit need may load (#4977). */
export const AfterPictures = createContext<(() => void) | undefined>(undefined);

function useAfterPictures(root: RefObject<HTMLElement | null>, on: boolean, then?: () => void): void {
  useEffect(() => {
    if (!on || !then || !root.current) return;
    const stop = new AbortController();
    void picturesSettled(root.current, stop.signal).then(() => {
      if (!stop.signal.aborted) then();
    });
    return () => stop.abort();
  }, [on, root, then]);
}

/** The list's trailers: the open game's plays alone, and the others are fetched while none is open. */
export function useListTrailers(
  root: RefObject<HTMLElement | null>,
  games: readonly GameSummary[],
  active: string | null | undefined,
  idle: boolean,
): void {
  useEffect(() => () => stopTrailers(), []);
  useEffect(() => stopOtherTrailers(active), [active]);
  useWarmTrailers(root, games, idle);
  useAfterPictures(root, games.length > 0, useContext(AfterPictures));
}
