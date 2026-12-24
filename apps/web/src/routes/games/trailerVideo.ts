import { closeFullscreenTrailer } from '../../components/glass/trailer-fullscreen';
import { getVolume, status } from '../../lib/sound';
import { apiResourceCredentials, apiResourceUrl } from '../../lib/api/origin';
import { musicBus, ramp } from '../../lib/sound/context';
import type { GameSummary } from './types';

type TrailerGame = Pick<GameSummary, 'trailerUrl'>;

// The selecting gesture starts the same element that GameTrailer later adopts on iOS.
const videos = new Map<string, HTMLVideoElement>();
// Retired trailers still fading out: their last frame can still be copied.
const fading = new Map<string, HTMLVideoElement>();
// Each trailer's own fade toward silent (0) or full (1), as a fraction of the app volume.
const levels = new WeakMap<HTMLVideoElement, { level: number; timer?: number }>();
const fadeSeconds = 0.6;
const fadeSteps = 12;
let selectedUrl: string | undefined;

// The sound plays from the video element itself, so it stays with the picture through every loop and replay. Routed
// through Web Audio (createMediaElementSource), WebKit on iPhone let it fall further behind the picture on each loop.
// iOS ignores element volume: there a fade-out mutes at once instead of ramping.
function volumeWorks(video: HTMLVideoElement): boolean {
  const before = video.volume;
  video.volume = before === 0.5 ? 0.25 : 0.5;
  const works = video.volume !== before;
  video.volume = before;
  return works;
}

function fadeTrailer(video: HTMLVideoElement, target: number): void {
  const state = levels.get(video) ?? { level: 0 };
  levels.set(video, state);
  window.clearInterval(state.timer);
  if (target === 0 && !volumeWorks(video)) video.muted = true;
  const start = state.level;
  let step = 0;
  state.timer = window.setInterval(
    () => {
      step += 1;
      state.level = start + ((target - start) * step) / fadeSteps;
      video.volume = Math.min(1, Math.max(0, state.level * getVolume()));
      if (step >= fadeSteps) window.clearInterval(state.timer);
    },
    (fadeSeconds * 1000) / fadeSteps,
  );
}

function fadeMenu(trailerActive: boolean): void {
  ramp(musicBus, trailerActive ? 0 : 0.5, fadeSeconds);
}

// Keep outgoing media in the document while React removes its original host.
function preserve(video: HTMLVideoElement): void {
  video.removeAttribute('aria-label');
  video.setAttribute('aria-hidden', 'true');
  video.style.cssText = 'position:fixed;width:1px;height:1px;opacity:0;pointer-events:none';
  document.body.appendChild(video);
}

function retire(url: string, video: HTMLVideoElement): void {
  videos.delete(url);
  fading.set(url, video);
  fadeTrailer(video, 0);
  preserve(video);
  window.setTimeout(
    () => {
      video.pause();
      video.remove();
      if (fading.get(url) === video) fading.delete(url);
      clearInterval(levels.get(video)?.timer);
    },
    fadeSeconds * 1000 + 200,
  );
}

function activate(url: string, video: HTMLVideoElement): void {
  if (selectedUrl !== url || videos.get(url) !== video) return;
  fadeTrailer(video, 1);
  fadeMenu(!video.muted || status() === 'off');
  for (const [other, outgoing] of videos) if (other !== url) retire(other, outgoing);
}

export function trailerVideo(url: string): HTMLVideoElement {
  let video = videos.get(url);
  if (!video) {
    video = document.createElement('video');
    video.loop = true;
    video.muted = true;
    video.playsInline = true;
    video.preload = 'auto';
    video.crossOrigin = apiResourceCredentials(url) ?? 'anonymous';
    video.src = apiResourceUrl(url);
    video.volume = 0;
    const shown = video;
    shown.addEventListener('playing', () => {
      shown.setAttribute('data-playing', '');
      activate(url, shown);
    });
    videos.set(url, video);
  }
  return video;
}

/** The trailer's element only if it has shown a frame; never creates one. */
export function playedTrailer(url: string): HTMLVideoElement | undefined {
  const video = videos.get(url) ?? fading.get(url);
  return video?.hasAttribute('data-playing') ? video : undefined;
}

export function activeTrailerUrl(game: TrailerGame): string | undefined {
  return game.trailerUrl ?? undefined;
}

/** Apply sound changes to an already playing trailer, including an autoplay-muted fallback. */
export function syncTrailerSound(video: HTMLVideoElement, muted: boolean): void {
  video.muted = muted;
  const state = levels.get(video);
  if (state) video.volume = Math.min(1, Math.max(0, state.level * getVolume()));
  if (video.hasAttribute('data-playing') && selectedUrl && videos.get(selectedUrl) === video) fadeMenu(true);
}

/** Plays inside a gesture when possible, falling back to muted playback if required. */
export function playTrailer(video: HTMLVideoElement): Promise<void> {
  const url = [...videos].find(([, item]) => item === video)?.[0];
  if (!url) return Promise.resolve();
  selectedUrl ??= url;
  video.muted = status() === 'off';
  if (!video.paused && video.hasAttribute('data-playing')) activate(url, video);
  return video.play().catch((error: unknown) => {
    if (selectedUrl !== url || videos.get(url) !== video) return;
    const failed = () => {
      if (selectedUrl !== url || videos.get(url) !== video) return;
      for (const [other, outgoing] of videos) retire(other, outgoing);
      fadeMenu(false);
    };
    if (!video.muted && (error as Error | undefined)?.name === 'NotAllowedError') {
      video.muted = true;
      return video.play().catch(failed);
    }
    failed();
  });
}

export function startTrailer(game: TrailerGame): void {
  const url = activeTrailerUrl(game);
  stopOtherTrailers(url);
  if (url) void playTrailer(trailerVideo(url));
}

/** Retain the outgoing audio until the new selection has started playing. */
export function stopOtherTrailers(url?: string | null): void {
  selectedUrl = url ?? undefined;
  if (!url) stopTrailers();
}

/** Fade closed trailers; an outgoing selection stays alive until its replacement plays. */
export function stopTrailers(urls?: Iterable<string | null | undefined>): void {
  closeFullscreenTrailer();
  if (!urls) selectedUrl = undefined;
  for (const url of urls ?? [...videos.keys()]) {
    const video = url ? videos.get(url) : undefined;
    if (!url || !video) continue;
    if (selectedUrl && selectedUrl !== url) {
      preserve(video);
      continue;
    }
    retire(url, video);
    if (selectedUrl === url) selectedUrl = undefined;
  }
  if (!selectedUrl) {
    for (const [url, video] of videos) retire(url, video);
    fadeMenu(false);
  } else if (videos.size === 0) fadeMenu(false);
}
