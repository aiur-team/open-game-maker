import { existsSync, renameSync, rmSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';

import { sideBySide } from '@ogm/gm-verify';

import type { QaPage } from './qa-multiplayer-types.js';

export const PHONE = { width: 390, height: 844 };
/**
 * Pixels per CSS pixel in a recording. A scale that Playwright only emulates never reaches the recorder, so a browser
 * must also be launched with `--force-device-scale-factor` set to it.
 */
export const PHONE_SCALE = 2;
const TIMEOUT_MS = 90_000;
/** A recorder writes its file only once it has caught up, which takes minutes after a long match on a busy machine. */
const ENCODE_MS = 5 * 60_000;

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

/** One match: each player's own phone at 60 fps, a last still of it, and all these phones side by side. */
export type Recording = { clips: string[]; stills: string[]; all: string };

export function recordingIn(dir: string, match: 'match' | 'rematch', numbers: readonly number[]): Recording {
  const player = match === 'match' ? 'player' : `${match}-player`;
  const files = (kind: string) => numbers.map((number) => join(dir, `${player}-${number}.${kind}`));
  return { clips: files('webm'), stills: files('png'), all: join(dir, `${match}.mp4`) };
}

export async function startRecording(pages: QaPage[], scale: number, { clips }: Recording): Promise<boolean> {
  const started = await Promise.allSettled(
    pages.map((page, index) => {
      const size = { width: PHONE.width * scale, height: PHONE.height * scale };
      return withinDeadline(page.screencast.start({ path: clips[index]!, size, fps: 60, quality: 95 }), TIMEOUT_MS);
    }),
  );
  return started.every((entry) => entry.status === 'fulfilled');
}

/** Stop before the next lobby opens: it shows the room's code. */
export async function stopRecording(pages: QaPage[], { stills }: Recording): Promise<boolean> {
  const stopped = await Promise.allSettled(
    pages.map(async (page, index) => {
      try {
        await withinDeadline(page.screenshot({ path: stills[index]! }), TIMEOUT_MS);
      } finally {
        await withinDeadline(page.screencast.stop(), ENCODE_MS);
      }
    }),
  );
  return stopped.every((entry) => entry.status === 'fulfilled');
}

/**
 * Encode the side-by-side clip. A failed match keeps each player's raw clip under a `failed-` name, to see what went
 * wrong and never to publish: it may have ended back in a lobby that shows the room's code.
 */
export function finishRecording({ clips, all }: Recording, keep: boolean): boolean {
  let encoded = false;
  try {
    if (keep) sideBySide(clips, all, true);
    encoded = keep;
  } catch {
    // The caller reports the failed check; ffmpeg's own message names private paths.
  }
  if (!encoded) {
    rmSync(all, { force: true });
    for (const clip of clips) if (existsSync(clip)) renameSync(clip, join(dirname(clip), `failed-${basename(clip)}`));
  }
  return encoded;
}
