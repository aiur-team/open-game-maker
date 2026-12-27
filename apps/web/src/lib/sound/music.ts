import { openRanged } from '@gm/sdk/audio-ranged';
import { MusicStream } from '@gm/sdk/audio-stream';

import { fetchApiResource } from '../api/origin';
import { appLoaded } from '../title-start';
import { ctx, node, notify, ramp, musicBus, sfxBus } from './context';

// Swap a track by changing its file name: any file in public/art/music (tools/town.sh builds every Kenney Music Loops
// track there). A track with loop points plays its intro once, then loops between them (seconds, from each track's asset
// card). fallback plays when the file isn't there (for example, an explicit public-only build has no Sidetrax tracks).
export const MUSIC: Record<'title' | 'menu', { file: string; loop: [number, number]; fallback: string }> = {
  title: { file: 'underground', loop: [55.904, 133.898], fallback: 'space-cadet' },
  menu: { file: 'camelot', loop: [42.983, 119.329], fallback: 'mishief-stroll' },
};

export const EDITOR_MUSIC = [
  { file: 'editor-distance', loop: [173.023, 365.013], fallback: 'space-cadet' },
  { file: 'editor-quasar', loop: [114.95, 216.99], fallback: 'space-cadet' },
  { file: 'editor-weightlessness', loop: [69, 133.0105], fallback: 'space-cadet', gain: 1.778 },
  { file: 'editor-cosmic-space', loop: [25, 61], fallback: 'space-cadet' },
  { file: 'editor-painful', loop: [1.34, 97.339], fallback: 'space-cadet' },
  { file: 'editor-avalanche', loop: [15.928, 111.916], fallback: 'space-cadet' },
] satisfies MusicDef[];

type Track = { name: string; g: GainNode; stop?: () => void };

/** Long music is a stream: decoded a piece at a time while it plays. */
type Sound = AudioBuffer | MusicStream;
const files = new Map<string, Promise<Sound | null>>();
class MissingAssetError extends Error {}
const licensedMusic = new Set([MUSIC.title.file, MUSIC.menu.file, ...EDITOR_MUSIC.map((track) => track.file)]);
let missingLicensedMusicLogged = false;

/** A name is a file in public/art/<dir>; a game's loading track URL is fetched as it is. */
export function load(dir: 'sfx', name: string): Promise<AudioBuffer | null>;
export function load(dir: 'music', name: string): Promise<Sound | null>;
export function load(dir: 'music' | 'sfx', name: string): Promise<Sound | null> {
  const url = /^https?:\/\//u.test(name) || name.startsWith('/api/v1/artifacts/media/');
  const key = url ? name : `${dir}/${name}`;
  let file = files.get(key);
  if (!file) {
    const get = async (init?: RequestInit) => {
      const r = await (url ? fetchApiResource(name, init) : fetch(`/art/${key}.mp3`));
      if (r.status !== 416 && (!r.ok || !r.headers.get('content-type')?.toLowerCase().startsWith('audio/'))) {
        throw new MissingAssetError();
      }
      return r;
    };
    // A game's loading track plays while the game downloads, so a long one is fetched as it plays (#4416). The app's
    // own tracks stay whole, for the service worker to keep.
    file = (url && dir === 'music' ? openRanged(get) : Promise.resolve(null))
      .then(async (opened): Promise<Sound> => {
        if (opened instanceof MusicStream) return opened;
        const b = opened ?? (await (await get()).arrayBuffer());
        return (dir === 'music' ? MusicStream.open(b) : null) ?? (await ctx.decodeAudioData(b));
      })
      .catch((e: unknown) => {
        if (dir === 'music' && licensedMusic.has(name) && e instanceof MissingAssetError) {
          if (!missingLicensedMusicLogged) {
            console.info('sound: licensed music unavailable; using built-in fallback');
            missingLicensedMusicLogged = true;
          }
        } else {
          console.warn('sound', key, e);
        }
        return null;
      });
    files.set(key, file);
  }
  return file;
}

// On the title screen both tracks are fetched early, so the first tap plays straight away: the title's own once the app
// is loaded, the menu's after it. Elsewhere they wait until music is wanted: 5 MB of audio would hold back the games list's art.
const startsOnTitle = location.pathname === '/';
export const titleReady: Promise<Sound | null> = startsOnTitle
  ? appLoaded.then(() => load('music', MUSIC.title.file))
  : Promise.resolve(null);
if (startsOnTitle) void titleReady.then(() => load('music', MUSIC.menu.file));

function end(layer: Track, s: number): void {
  ramp(layer.g, 0, s);
  setTimeout(
    () => {
      layer.stop?.();
      layer.g.disconnect();
    },
    s * 1000 + 200,
  );
}

/* Someone who plays a track, such as a row of the asset browser, hears only that: the app's own music waits for it. */
export const soundtrack = node(musicBus, 1);
const YIELD_FADE_S = 0.4;
const heard = new Set<EventTarget>();
function yieldTo({ target }: Event): void {
  if (!(target instanceof HTMLAudioElement)) return;
  if (target.paused || target.error) heard.delete(target);
  else heard.add(target);
  ramp(soundtrack, heard.size > 0 ? 0 : 1, YIELD_FADE_S);
}
document.addEventListener(
  'play',
  (event) => {
    if (!(event.target instanceof HTMLAudioElement)) return;
    // A list that closes takes its player out of the page before pausing it, so listen on the player itself.
    for (const type of ['pause', 'error', 'emptied']) event.target.addEventListener(type, yieldTo);
    yieldTo(event);
  },
  true,
);

let track: Track | null = null;
const introDone = new Set<string>(); // tracks whose intro has played: coming back to them starts at the loop

let generation = 0;
type MusicDef = { file: string; loop: [number, number] | null; fallback: string; gain?: number };

async function playMusic(def: MusicDef | null, fade: number, request: number): Promise<void> {
  const name = def?.file;
  if (track?.name === name) return;
  if (!def || !name) {
    if (track) end(track, fade);
    track = null;
    return;
  }
  let buf = await load('music', name);
  let loop: [number, number] | null = def.loop;
  let usingFallback = !buf;
  if (!buf) {
    buf = await load('music', def.fallback);
    loop = null;
  }
  const offset = loop && introDone.has(name) ? loop[0] : 0;
  const prepare = (sound: Sound | null) =>
    sound instanceof MusicStream
      ? sound.prepare(ctx, { offset, ...(loop ? { loop } : {}) }).catch(() => null)
      : Promise.resolve(null);
  let voice = await prepare(buf);
  // A track still being fetched can fail here: play the fallback, and load the track again at the next ask.
  if (!voice && buf instanceof MusicStream && !usingFallback) {
    files.delete(name);
    buf = await load('music', def.fallback);
    loop = null;
    usingFallback = true;
    voice = await prepare(buf);
  }
  if (generation !== request || !buf || (buf instanceof MusicStream && !voice)) return;
  const previous = track;
  const me: Track = (track = { name, g: node(soundtrack, 0) });
  if (voice) {
    voice.start(me.g);
    me.stop = () => voice.stop();
  } else if (!(buf instanceof MusicStream)) {
    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.loop = true;
    if (loop) [src.loopStart, src.loopEnd] = loop;
    src.connect(me.g);
    src.start(0, offset);
    me.stop = () => src.stop();
  }
  introDone.add(name);
  ramp(me.g, usingFallback ? 1 : (def.gain ?? 1), fade);
  if (previous) end(previous, fade);
}

type MusicMode = 'title' | 'menu' | 'editor' | 'loading' | 'off';
let want: MusicMode = 'off';
let editorTrack: MusicDef = EDITOR_MUSIC[0];
let lastEditorIndex = -1;

function chooseEditorTrack(): MusicDef {
  // Persist only the last choice, so a new editor session cannot repeat it.
  try {
    const stored = localStorage.getItem('ogm.editorMusic');
    if (stored !== null && /^[0-5]$/u.test(stored)) lastEditorIndex = Number(stored);
  } catch {
    /* Storage can be unavailable in private browsing. */
  }
  const offset = 1 + Math.floor(Math.random() * (EDITOR_MUSIC.length - 1));
  lastEditorIndex =
    lastEditorIndex < 0
      ? Math.floor(Math.random() * EDITOR_MUSIC.length)
      : (lastEditorIndex + offset) % EDITOR_MUSIC.length;
  try {
    localStorage.setItem('ogm.editorMusic', String(lastEditorIndex));
  } catch {
    /* Keep the in-memory selection. */
  }
  return EDITOR_MUSIC[lastEditorIndex]!;
}
let loadingTrack: string | null = null;
/** `loading` plays a game's own loading track (a URL), or the title music when it has none. */
export function set(next: MusicMode, fade = 1.6, track: string | null = null): void {
  if (want === 'editor' && next !== 'editor') {
    for (const candidate of EDITOR_MUSIC) files.delete(`music/${candidate.file}`);
  }
  if (next === 'editor' && want !== 'editor') {
    editorTrack = chooseEditorTrack();
    // Keep only the selected editor buffer; the fading source retains its buffer until it stops.
    for (const candidate of EDITOR_MUSIC) {
      if (candidate.file !== editorTrack.file) files.delete(`music/${candidate.file}`);
    }
  }
  want = next;
  loadingTrack = next === 'loading' ? track : null;
  const request = ++generation;
  if (ctx.state !== 'running' && next !== 'off') return;
  // Route cleanup and the next screen's effect run together; don't fade between them.
  if (next === 'off') {
    queueMicrotask(() => {
      if (generation === request) void playMusic(null, fade, request);
    });
  } else {
    void playMusic(
      next === 'loading' && loadingTrack
        ? { file: loadingTrack, loop: null, fallback: MUSIC.title.file }
        : next === 'editor'
          ? editorTrack
          : MUSIC[next === 'loading' ? 'title' : next],
      fade,
      request,
    );
  }
}

export function cue(name: string, vol = 0.6): void {
  if (ctx.state !== 'running') return;
  void load('sfx', name).then((b) => {
    if (!b) return;
    const s = ctx.createBufferSource();
    s.buffer = b;
    s.connect(node(sfxBus, vol));
    s.start();
  });
}

// what should be playing is applied again whenever the browser lets audio run
ctx.addEventListener('statechange', () => {
  if (ctx.state === 'running') set(want, 0.8, loadingTrack);
  notify();
});
