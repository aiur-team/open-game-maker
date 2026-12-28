import { BUS_GAINS } from '@gm/sdk/bus-gains';

import { loadSettings } from '../../features/editor/hud/settings';
import { ctx, node, output, ramp } from './context';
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
  level.gain.value = BUS_GAINS[kind] * 10 ** (buildGainDb(kind, sound) / 20);
  level.disconnect();
  level.connect(kind === 'music' ? music : sounds);
}
