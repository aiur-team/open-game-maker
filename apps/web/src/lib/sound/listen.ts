import { MusicStream } from '@gm/sdk/audio-stream';
import { BUS_GAINS } from '@gm/sdk/bus-gains';

import { loadSettings } from '../../features/editor/hud/settings';
import { ctx, node, output, ramp } from './context';
import { fetchApiResource } from '../api/origin';
import { buildGainDb, type AssetSound, type SoundKind } from './level';

/* The player's own volumes, as a game applies them to its music and to everything else. */
type Volumes = { mute?: boolean; volume: number; musicVolume?: number };
const musicVolume = ({ mute, volume, musicVolume = volume }: Volumes) => (mute ? 0 : musicVolume);
const soundVolume = ({ mute, volume }: Volumes) => (mute ? 0 : volume);

function saved(): Volumes {
  try {
    return loadSettings();
  } catch {
    return { volume: 1 };
  }
}
const start = saved();
const music = node(output, musicVolume(start));
const sounds = node(output, soundVolume(start));
window.addEventListener('ogm:player-settings', (event) => {
  const settings = (event as CustomEvent<Volumes>).detail;
  ramp(music, musicVolume(settings), 0.05);
  ramp(sounds, soundVolume(settings), 0.05);
});

/** The game's own gain and the build's for a file, together. */
const gainOf = (kind: SoundKind, sound?: AssetSound) => BUS_GAINS[kind] * 10 ** (buildGainDb(kind, sound) / 20);

const levels = new WeakMap<HTMLMediaElement, GainNode>();

/**
 * Plays a media element as loud as its file will be in a game. iPhones and iPads ignore `volume` on an element, so its
 * sound goes through Web Audio. A browser connects an element once in its life.
 */
export function listen(element: HTMLMediaElement, kind: SoundKind, sound?: AssetSound): void {
  let level = levels.get(element);
  if (!level) {
    level = ctx.createGain();
    ctx.createMediaElementSource(element).connect(level);
    levels.set(element, level);
  }
  level.gain.value = gainOf(kind, sound);
  level.disconnect();
  level.connect(kind === 'music' ? music : sounds);
}

type Song = { sound?: AssetSound; vol?: number; loop?: [number, number] };
const FADE_S = 0.3;

/**
 * Plays a whole song round and round as a game would: with the gain and the loop the game gives it. It needs no tap of
 * its own, which a player element does on an iPhone. Aborting the signal fades it out. It rejects when it can't play.
 */
export async function playSong(url: string, { sound, vol = 1, loop }: Song, signal: AbortSignal): Promise<void> {
  const response = await fetchApiResource(url, { signal });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const bytes = await response.arrayBuffer();
  const stream = MusicStream.open(bytes);
  let level: GainNode;
  let stop: (at: number) => void;
  if (stream) {
    const voice = await stream.prepare(ctx, loop ? { loop } : {});
    if (signal.aborted) return;
    level = node(music, 0);
    voice.start(level);
    stop = (at) => voice.stop(at);
  } else {
    const source = ctx.createBufferSource();
    source.buffer = await ctx.decodeAudioData(bytes);
    if (signal.aborted) return;
    source.loop = true;
    if (loop) [source.loopStart, source.loopEnd] = loop;
    level = node(music, 0);
    source.connect(level);
    source.start();
    stop = (at) => source.stop(at);
  }
  ramp(level, gainOf('music', sound) * vol, FADE_S);
  signal.addEventListener('abort', () => {
    ramp(level, 0, FADE_S);
    stop(ctx.currentTime + FADE_S * 2);
  });
}
