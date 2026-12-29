import { join } from 'node:path';

import { openGame, type launch } from './browser.js';
import { ffmpeg } from './capture.js';
import type { TrailerOptions, TrailerScript } from './trailer.js';
import { trailerStemArgs } from './trailer-audio.js';
import { PORTRAIT_SIZE } from './trailer-check.js';
import { soundLogCues, type SoundLog } from './trailer-log.js';
import type { TrailerMenus } from './trailer-menus.js';
import {
  capturedSoundtrack,
  snapTrailerCut,
  soundEffectLog,
  soundtrackCues,
  SoundtrackTooShortError,
  type CapturedSoundtrack,
} from './trailer-soundtrack.js';
import { recordTrailerVideo } from './trailer-video.js';

function readSoundLog(game: Awaited<ReturnType<typeof openGame>>): Promise<(SoundLog & { sdk?: boolean }) | undefined> {
  return game.game.evaluate(
    () => (window as unknown as { __gmTrailerAudio?: SoundLog & { sdk?: boolean } }).__gmTrailerAudio,
  );
}

export async function captureScenes(
  browser: Awaited<ReturnType<typeof launch>>,
  origin: string,
  tmp: string,
  options: TrailerOptions & { fps: number; menus: TrailerMenus },
): Promise<{ scenes: TrailerScript; soundtrack: PreparedSoundtrack }> {
  const { fps, menus, portrait } = options;
  let nominalEnd = 0;
  let endFrame = 0;
  let bpm = options.bpm;
  let score: CapturedSoundtrack | undefined;
  const samples = new Map<string, CapturedSoundtrack>();
  const scenes: TrailerScript = [];
  const effects = new Set<string>();
  for (const [index, scene] of options.script.entries()) {
    const target = new URL(origin);
    if (scene.scenario) target.searchParams.set('scenario', scene.scenario);
    const game = await openGame(browser, target.href, {
      viewport: 'phone',
      tier: 'mobile',
      trailerAudio: true,
      contextOptions: {
        viewport: portrait ? { width: 360, height: 640 } : { width: 640, height: 360 },
        deviceScaleFactor: 1,
      },
    });
    try {
      if (index === 0 && bpm === undefined) {
        const startup = await readSoundLog(game);
        if (startup?.sdk) bpm = capturedSoundtrack(startup, options.musicId)?.bpm;
      }
      nominalEnd += Math.round(scene.seconds * fps);
      const cut =
        bpm !== undefined && index < options.script.length - 1 ? snapTrailerCut(nominalEnd, fps, bpm) : nominalEnd;
      const seconds = (cut - endFrame) / fps;
      const label = scene.scenario ? `scenario ${scene.scenario}` : 'scenario';
      if (seconds <= 0 || scene.inputs.some((step) => step.t >= seconds))
        throw new Error(`${label} (scene ${index + 1}): adjust the duration or inputs to fit the soundtrack beat`);
      await recordTrailerVideo(
        game.hooks,
        {
          script: scene.inputs,
          seconds,
          fps,
          surface: scene.surface,
          menus,
          ...(portrait ? { size: PORTRAIT_SIZE } : {}),
        },
        join(tmp, `${index}.mp4`),
      ).catch((error: unknown) => {
        throw new Error(`${label} (scene ${index + 1}): ${error instanceof Error ? error.message : String(error)}`, {
          cause: error,
        });
      });
      const log = await readSoundLog(game);
      if (!log?.sdk) throw new Error('game did not expose captured SDK audio events');
      score ??= capturedSoundtrack(log, options.musicId);
      bpm ??= score?.bpm;
      if (!score && options.musicId === undefined) {
        for (const event of log.events) {
          if (event.type !== 'sample' || !event.musicBus || samples.has(event.url) || event.gain <= 0) continue;
          const sample = capturedSoundtrack({ ...log, events: [event] }, event.id);
          if (sample) samples.set(event.url, sample);
        }
      }
      const cues = soundLogCues(soundEffectLog(log), options.serveDir, origin, seconds, tmp);
      for (const cue of cues) effects.add(cue.file);
      ffmpeg('ffmpeg', trailerStemArgs(join(tmp, `${index}.wav`), seconds, cues));
      scenes.push({ ...scene, seconds });
      endFrame = cut;
    } finally {
      await game.close();
    }
  }
  const duration = endFrame / fps;
  const soundtrack = score
    ? prepareSoundtrack(score, options, origin, duration)
    : useSampleSoundtrack(samples.values(), options, origin, duration);
  if (!soundtrack)
    throw new Error(
      options.musicId
        ? `the game did not request audible SDK soundtrack ${options.musicId}`
        : 'the game did not request audible SDK soundtrack audio',
    );
  if (soundtrack.bpm === undefined && soundtrack.cues.some((cue) => effects.has(cue.file)))
    throw new Error(
      `the game also plays its soundtrack ${soundtrack.source} as an effect, so the scenes cannot be recorded ` +
        'without music; play it on the music bus',
    );
  if (bpm !== undefined) {
    let frame = 0;
    for (const scene of scenes.slice(0, -1)) {
      frame += Math.round(scene.seconds * fps);
      if (frame !== snapTrailerCut(frame, fps, bpm))
        throw new Error(`the soundtrack tempo was detected after an off-beat cut; set --bpm ${bpm} before capture`);
    }
  }
  return { scenes, soundtrack };
}

type PreparedSoundtrack = ReturnType<typeof prepareSoundtrack>;

function prepareSoundtrack(score: CapturedSoundtrack, options: TrailerOptions, origin: string, duration: number) {
  const cues = soundtrackCues(score, options.serveDir, origin, duration, options.musicStart ?? 0);
  return { source: score.source, bpm: score.bpm, cues };
}

function useSampleSoundtrack(
  samples: Iterable<CapturedSoundtrack>,
  options: TrailerOptions,
  origin: string,
  duration: number,
): PreparedSoundtrack | undefined {
  for (const score of samples) {
    try {
      return prepareSoundtrack(score, options, origin, duration);
    } catch (error) {
      if (!(error instanceof SoundtrackTooShortError)) throw error;
    }
  }
}
