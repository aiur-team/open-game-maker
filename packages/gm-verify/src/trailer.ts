import { mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';

import { z } from 'zod';

import { launch } from './browser.js';
import { pageExceededMemory } from './browser-scope.js';
import { ffmpeg } from './capture.js';
import { trailerMixArgs, trailerStemArgs } from './trailer-audio.js';
import { trailerInputSchema } from './trailer-script.js';
import { PORTRAIT_FILE, TRAILER_FILE, TRAILER_RECORD, trailerRecord } from './trailer-check.js';
import type { TrailerMenus } from './trailer-menus.js';
import { renderedSongPath, writeTrailerMusic } from './trailer-music.js';
import { captureScenes } from './trailer-scenes.js';
import { nameSong, type SoundtrackOptions } from './trailer-soundtrack.js';
import { acquireSlot, type SemaphoreOptions } from './semaphore.js';
import { serveStatic } from './server.js';

const scenarioSchema = z.strictObject({
  scenario: z.string().min(1).max(100).optional(),
  seconds: z.number().positive().max(30),
  inputs: z.array(trailerInputSchema).default([]),
  surface: z.enum(['canvas', 'page']).default('canvas'),
});
export const trailerScriptSchema = z
  .array(scenarioSchema)
  .min(1)
  .max(30)
  .superRefine((scenarios, ctx) => {
    const seconds = scenarios.reduce((sum, scene) => sum + scene.seconds, 0);
    if (seconds < 15 || seconds > 30)
      ctx.addIssue({ code: 'custom', message: 'trailer duration must be 15–30 seconds' });
    for (const scene of scenarios) {
      if (scene.inputs.some((step) => step.t >= scene.seconds))
        ctx.addIssue({ code: 'custom', message: 'input falls outside its scenario' });
    }
  });
export type TrailerScript = z.output<typeof trailerScriptSchema>;

export type TrailerOptions = SoundtrackOptions & {
  serveDir: string;
  outDir: string;
  script: TrailerScript;
  software: boolean;
  fps?: number;
  menus?: TrailerMenus;
  slots?: SemaphoreOptions;
  portrait?: boolean;
  /** The sha256 of the original song file behind a game audio id, when the game locks one. */
  lockedSong?: (id: string) => string | undefined;
};

/**
 * Capture each named scenario in isolation, then assemble the game's one 16:9 trailer and its frame record, or with
 * `portrait` a 9:16 phone review cut. Both cuts include the soundtrack record.
 */
export async function captureTrailer(options: TrailerOptions): Promise<string[]> {
  const script = trailerScriptSchema.parse(options.script);
  const fps = options.fps ?? 30;
  const menus = options.menus ?? { selectors: [], routes: [] };
  const portrait = options.portrait === true;
  if (!Number.isInteger(fps) || fps < 1 || fps > 60) throw new Error('frame rate must be an integer from 1 to 60');
  if (options.bpm !== undefined && (!Number.isFinite(options.bpm) || options.bpm <= 0))
    throw new Error('soundtrack tempo must be positive');
  const sourceStart = options.musicStart ?? 0;
  if (!Number.isFinite(sourceStart) || sourceStart < 0) throw new Error('soundtrack start must be nonnegative');
  if (script.some((scene) => Math.abs(scene.seconds * fps - Math.round(scene.seconds * fps)) > 1e-7))
    throw new Error('scenario durations must align to the frame rate');
  const duration = script.reduce((frames, scene) => frames + Math.round(scene.seconds * fps), 0) / fps;
  mkdirSync(options.outDir, { recursive: true });
  const tmp = mkdtempSync(join(options.outDir, '.trailer-'));
  let slot: Awaited<ReturnType<typeof acquireSlot>> | undefined;
  let server: Awaited<ReturnType<typeof serveStatic>> | undefined;
  let browser: Awaited<ReturnType<typeof launch>> | undefined;
  const timeoutMs = Math.max(10 * 60_000, duration * 120_000);
  let timer: NodeJS.Timeout | undefined;
  let timedOut = false;
  try {
    slot = await acquireSlot(options.slots);
    timer = setTimeout(() => {
      timedOut = true;
      void browser?.close().catch(() => {});
    }, timeoutMs);
    server = await serveStatic(options.serveDir, { game: true });
    browser = await launch(options.software, options.software);
    if (timedOut) throw new Error(`trailer timed out after ${timeoutMs} ms`);
    const { scenes, soundtrack } = await captureScenes(browser, server.url, tmp, { ...options, script, fps, menus });
    const picture = join(tmp, 'picture.mp4');
    const list = writeConcat(tmp, 'picture', 'mp4', scenes);
    ffmpeg('ffmpeg', ['-f', 'concat', '-safe', '1', '-i', list, '-c', 'copy', picture]);
    const music = join(tmp, 'bed.wav');
    ffmpeg('ffmpeg', trailerStemArgs(music, duration, soundtrack.cues));
    const sfx = writeConcat(tmp, 'sfx', 'wav', scenes);
    const name = portrait ? PORTRAIT_FILE : TRAILER_FILE;
    const assembled = join(tmp, name);
    ffmpeg('ffmpeg', trailerMixArgs(picture, music, sfx, assembled));
    const bpm = options.bpm ?? soundtrack.bpm;
    const song = nameSong(soundtrack, music, renderedSongPath(assembled), duration, options.lockedSong);
    const musicRecord = writeTrailerMusic(assembled, duration, [
      { ...song, start: 0, end: duration, sourceStart, ...(bpm === undefined ? {} : { bpm }) },
    ]);
    if (browser && (await pageExceededMemory(browser))) throw new Error('page exceeded 4 GB');
    if (!portrait)
      writeFileSync(
        join(tmp, TRAILER_RECORD),
        JSON.stringify(trailerRecord(readFileSync(assembled), fps, menus, scenes), null, 2) + '\n',
      );
    const video = join(options.outDir, name);
    renameSync(assembled, video);
    const record = join(options.outDir, basename(musicRecord));
    renameSync(musicRecord, record);
    const songs = song.rendered ? [renderedSongPath(video)] : [];
    if (songs[0]) renameSync(renderedSongPath(assembled), songs[0]);
    if (portrait) return [video, record, ...songs];
    const frames = join(options.outDir, TRAILER_RECORD);
    renameSync(join(tmp, TRAILER_RECORD), frames);
    return [video, frames, record, ...songs];
  } catch (error) {
    if (browser && (await pageExceededMemory(browser))) throw new Error('page exceeded 4 GB', { cause: error });
    if (timedOut) throw new Error(`trailer timed out after ${timeoutMs} ms`, { cause: error });
    throw error;
  } finally {
    clearTimeout(timer);
    await browser?.close().catch(() => {});
    await server?.close().catch(() => {});
    slot?.release();
    rmSync(tmp, { recursive: true, force: true });
  }
}

function writeConcat(dir: string, name: string, extension: string, scenes: TrailerScript): string {
  const list = join(dir, `${name}.txt`);
  writeFileSync(
    list,
    scenes.map((scene, i) => `file '${i}.${extension}'\nduration ${scene.seconds.toFixed(6)}\n`).join(''),
  );
  return list;
}
