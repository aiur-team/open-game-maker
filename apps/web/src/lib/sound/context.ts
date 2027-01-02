// One Web Audio context for the whole app (a port of prototypes/studio-v0/sound.js). Browsers only start audio after a
// tap or key press; iOS only on touchend/pointerup, not pointerdown, and only keeps playing on the silent ringer with
// navigator.audioSession.type = 'playback'.
import { loadSettings, saveSettings } from '../../features/editor/hud/settings';
import { isStudioMuted, setStudioMuted } from './mute-state';

type AudioSessionNavigator = Navigator & { audioSession?: { type: string } };
type AudioWindow = Window & { webkitAudioContext?: typeof AudioContext };

export const ctx: AudioContext = new (window.AudioContext ?? (window as AudioWindow).webkitAudioContext!)();

const MUTE_KEY = 'ogm.sound';
const VOLUME_KEY = 'ogm.volume';

export function node(dest: AudioNode, v: number): GainNode {
  const g = ctx.createGain();
  g.gain.value = v;
  g.connect(dest);
  return g;
}

export function ramp(g: GainNode, v: number, s: number): void {
  g.gain.cancelScheduledValues(ctx.currentTime);
  g.gain.setTargetAtTime(v, ctx.currentTime, s / 4);
}

let muted = isStudioMuted();
let volume = Number(readStored(VOLUME_KEY) ?? 1);
if (!Number.isFinite(volume)) volume = 1;

// Fades everything out before a hide suspends the context and back in after the show resumes it (#4375).
export const output = node(ctx.destination, 1);
export const master = node(output, muted ? 0 : volume);
const mix = readMix();
export const musicBus = node(master, 0.5 * mix.music);
export const sfxBus = node(master, 0.6 * mix.effects);

function readMix(): { music: number; effects: number; mute?: boolean } {
  try {
    const value = loadSettings();
    return { music: value.musicVolume ?? value.volume, effects: value.volume, mute: value.mute };
  } catch {
    return { music: 1, effects: 1 };
  }
}

let settingsMute = mix.mute;
window.addEventListener('ogm:player-settings', (event) => {
  const value = (event as CustomEvent<{ mute?: boolean; musicVolume?: number; volume: number }>).detail;
  ramp(musicBus, 0.5 * (value.musicVolume ?? value.volume), 0.05);
  ramp(sfxBus, 0.6 * value.volume, 0.05);
  // Every setting comes with its Mute. Only a changed one counts, so a text size does not undo the app's own Mute.
  if (value.mute === undefined || value.mute === settingsMute) return;
  settingsMute = value.mute;
  if (value.mute !== muted) setMuted(value.mute);
});

export type SoundStatus = 'off' | 'on' | 'tap';
const listeners = new Set<(s: SoundStatus) => void>();
export const status = (): SoundStatus => (muted ? 'off' : ctx.state === 'running' ? 'on' : 'tap');
export const isMuted = () => muted;
export const isRunning = () => ctx.state === 'running';
export const onChange = (f: (s: SoundStatus) => void): (() => void) => {
  listeners.add(f);
  return () => listeners.delete(f);
};
export const notify = () => listeners.forEach((f) => f(status()));
window.addEventListener('ogm:studio-muted', (event) => {
  muted = (event as CustomEvent<boolean>).detail;
  ramp(master, muted ? 0 : volume, 0.2);
  notify();
});

// iOS interrupts the context for a call, Siri, a notification, the lock screen or another app, and the app suspends it
// in a background tab. iOS then refuses a resume without a tap, and after a background trip a context can report
// 'running' and stay silent until it is suspended and resumed inside a tap. So the next tap restarts it.
let stale = false;
let suspending = false;

export function unlock(): void {
  try {
    const nav = navigator as AudioSessionNavigator;
    // Voice capture holds 'play-and-record' while the mic is open (@ogm/voice-client); 'playback' would cut it off.
    if (nav.audioSession && nav.audioSession.type !== 'play-and-record') nav.audioSession.type = 'playback';
  } catch {
    /* older iOS throws on the setter */
  }
  if (document.hidden || (ctx.state === 'running' && !stale)) return;
  stale = false;
  // Both calls inside the tap: iOS accepts the resume only there.
  if (ctx.state === 'running') {
    suspending = true;
    void ctx
      .suspend()
      .catch(() => {})
      .finally(() => (suspending = false));
  }
  // iOS reports 'interrupted' as well as 'suspended', and older versions only unlock when a sound starts inside the tap
  ctx.resume().then(notify, () => {});
  const s = ctx.createBufferSource();
  s.buffer = ctx.createBuffer(1, 1, 22050);
  s.connect(ctx.destination);
  s.start(0);
}

/* A tap inside a game reaches only the game's frame, which tells the host (frame.ts onGesture). Browsers that pass the
 * tap's activation up to the app resume here; iOS does not, so one invisible cover over the game takes the next tap on
 * the app page itself. */
export function resumeFromGame(layer: HTMLElement): void {
  unlock();
  window.setTimeout(() => {
    if (ctx.state === 'running' || document.hidden || layer.querySelector('[data-sound-resume]')) return;
    const cover = document.createElement('div');
    cover.dataset.soundResume = '';
    cover.setAttribute('aria-hidden', 'true');
    const box = layer.getBoundingClientRect();
    cover.style.cssText = `position:fixed;left:${box.left}px;top:${box.top}px;width:${box.width}px;height:${box.height}px;z-index:2147483647;background:transparent;touch-action:none`;
    const done = () => {
      unlock();
      cover.remove();
      ctx.removeEventListener('statechange', running);
    };
    const running = () => {
      if (ctx.state === 'running') done();
    };
    cover.addEventListener('touchend', done);
    cover.addEventListener('pointerup', done);
    ctx.addEventListener('statechange', running);
    layer.appendChild(cover);
  }, 300);
}

/** One Mute for the app, the songs in the editor and the games: these two follow the player's settings (#4428). */
export function setMuted(m: boolean): void {
  setStudioMuted(m);
  writeStored(MUTE_KEY, m ? 'off' : 'on');
  const settings = loadSettings();
  if (settings.mute !== m) saveSettings({ ...settings, mute: m });
  if (!m) unlock();
}

// A Mute the Play menu saved while there were two. One of the app's alone stays so until the next press: games it never
// silenced must not fall silent by themselves.
if (mix.mute && !muted) setMuted(true);

export const getVolume = () => volume;
export function setVolume(v: number): void {
  volume = Math.max(0, Math.min(1, v));
  writeStored(VOLUME_KEY, String(volume));
  if (muted && volume > 0) setMuted(false);
  else {
    ramp(master, muted ? 0 : volume, 0.05);
    notify();
  }
}

for (const ev of ['pointerup', 'touchend', 'keydown', 'click']) {
  window.addEventListener(ev, unlock, { capture: true });
}

ctx.addEventListener('statechange', () => {
  if (ctx.state !== 'running' && !suspending) stale = true;
  notify();
});

// nothing plays in a background tab; a bare suspend or resume stops or starts the wave mid-cycle and clicks
const HIDE_FADE_S = 0.06;
const SHOW_FADE_S = 0.3;
// The fade is exponential: this long after its start it is 52 dB down.
const HIDE_END_S = HIDE_FADE_S * 1.5;
// A clock that stands still must not keep a hidden page's context running.
const HIDE_LIMIT_MS = 500;
let hiding: ReturnType<typeof setTimeout> | undefined;
const suspend = () => {
  clearTimeout(hiding);
  if (ctx.state !== 'running') return;
  suspending = true;
  void ctx.suspend().finally(() => (suspending = false));
};
const hide = () => {
  stale = true;
  ramp(output, 0, HIDE_FADE_S);
  const end = ctx.currentTime + HIDE_END_S;
  const limit = Date.now() + HIDE_LIMIT_MS;
  // A timer alone can fire before a loaded machine has rendered the fade, so ask the audio clock (#4406).
  const wait = () => {
    if (ctx.currentTime < end && Date.now() < limit) hiding = setTimeout(wait, 10);
    else suspend();
  };
  clearTimeout(hiding);
  hiding = setTimeout(wait, HIDE_END_S * 1000);
};
const show = () => {
  if (document.hidden) return;
  clearTimeout(hiding);
  // From silence when suspended: a pagehide suspends at once, with the audio clock stopped before the fade-out ran.
  if (ctx.state !== 'running') {
    output.gain.cancelScheduledValues(ctx.currentTime);
    output.gain.setValueAtTime(0, ctx.currentTime);
  }
  output.gain.setTargetAtTime(1, ctx.currentTime, SHOW_FADE_S / 4);
  ctx.resume().then(notify, () => {});
};
document.addEventListener('visibilitychange', () => (document.hidden ? hide() : show()));
// the back/forward cache freezes timers at once, so a page being put away suspends without waiting for the fade
window.addEventListener('pagehide', () => {
  hide();
  suspend();
});
window.addEventListener('pageshow', show);

function readStored(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function writeStored(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch {
    /* private mode */
  }
}
