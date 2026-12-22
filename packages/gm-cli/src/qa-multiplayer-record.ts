import { rmSync } from 'node:fs';
import { join } from 'node:path';

import { sideBySide } from '@ogm/gm-verify';

import type { Pair, QaPage } from './qa-multiplayer-types.js';

export const PHONE = { width: 390, height: 844 };
/**
 * Pixels per CSS pixel in a recording. A scale that Playwright only emulates never reaches the recorder, so a browser
 * must also be launched with `--force-device-scale-factor` set to it.
 */
export const PHONE_SCALE = 2;
const TIMEOUT_MS = 90_000;

/** Bound a step that waits on a browser or on game-provided code, so an abandoned one cannot hold the run. */
export async function withinDeadline<T>(action: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      action,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error('journey timed out')), ms);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/** One match: each player's own phone at 60 fps, a last still of it, and both phones side by side. */
export type Recording = { clips: Pair<string>; stills: Pair<string>; both: string };

export function recordingIn(dir: string, match: 'match' | 'rematch'): Recording {
  const player = match === 'match' ? 'player' : `${match}-player`;
  const files = (kind: string): Pair<string> => [join(dir, `${player}-1.${kind}`), join(dir, `${player}-2.${kind}`)];
  return { clips: files('webm'), stills: files('png'), both: join(dir, `${match}.mp4`) };
}

export async function startRecording(
  pages: Pair<QaPage>,
  scales: Pair<number>,
  { clips }: Recording,
): Promise<boolean> {
  const started = await Promise.allSettled(
    pages.map((page, index) => {
      const size = { width: PHONE.width * scales[index]!, height: PHONE.height * scales[index]! };
      return withinDeadline(page.screencast.start({ path: clips[index]!, size, fps: 60, quality: 95 }), TIMEOUT_MS);
    }),
  );
  return started.every((entry) => entry.status === 'fulfilled');
}

/** Stop before the next lobby opens: it shows the room's code. */
export async function stopRecording(pages: Pair<QaPage>, { stills }: Recording): Promise<boolean> {
  const stopped = await Promise.allSettled(
    pages.map(async (page, index) => {
      try {
        await withinDeadline(page.screenshot({ path: stills[index]! }), TIMEOUT_MS);
      } finally {
        await withinDeadline(page.screencast.stop(), TIMEOUT_MS);
      }
    }),
  );
  return stopped.every((entry) => entry.status === 'fulfilled');
}

/** Encode the side-by-side clip. A failed match keeps no clips: it may have ended back in a lobby. */
export function finishRecording({ clips, both }: Recording, keep: boolean): boolean {
  let encoded = false;
  try {
    if (keep) sideBySide(clips, both, true);
    encoded = keep;
  } catch {
    // The caller reports the failed check; ffmpeg's own message names private paths.
  }
  if (!encoded) for (const file of [...clips, both]) rmSync(file, { force: true });
  return encoded;
}
