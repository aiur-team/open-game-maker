const HISTORY_KEY = '__ogmTrailerFullscreen';
let nextHistoryId = 1;
let activeCloser: (() => void) | null = null;

export type ViewportOrientation = 'portrait' | 'landscape';

export function viewportOrientation(win: Window = window): ViewportOrientation {
  return win.innerWidth > win.innerHeight ? 'landscape' : 'portrait';
}

export function isPhonePortrait(win: Window = window): boolean {
  return win.innerWidth <= 600 && win.innerHeight > win.innerWidth;
}

export function isWideVideo(video: HTMLVideoElement | null): boolean {
  if (!video || video.videoWidth === 0 || video.videoHeight === 0) return true;
  return video.videoWidth > video.videoHeight;
}

export function shouldRotateFullscreen(video: HTMLVideoElement | null, win: Window = window): boolean {
  return isPhonePortrait(win) && isWideVideo(video);
}

/** Moves a video node without resetting playback position or reloading its audio track. */
export function moveVideoPreservingPlayback(video: HTMLVideoElement, target: HTMLElement, resume = false): void {
  const wasPlaying = !video.paused;
  if (video.parentElement !== target) target.replaceChildren(video);
  if ((wasPlaying || resume) && video.paused && !document.hidden) {
    void video.play()?.catch(() => undefined);
  }
}

export function registerFullscreenTrailer(close: () => void): () => void {
  if (activeCloser && activeCloser !== close) activeCloser();
  activeCloser = close;
  return () => {
    if (activeCloser === close) activeCloser = null;
  };
}

export function closeFullscreenTrailer(): void {
  activeCloser?.();
}

function readHistoryId(): number | null {
  const state = window.history.state as Record<string, unknown> | null;
  const value = state && typeof state === 'object' ? state[HISTORY_KEY] : undefined;
  return typeof value === 'number' ? value : null;
}

export function hasFullscreenHistory(id: number): boolean {
  return readHistoryId() === id;
}

export function pushFullscreenHistory(): number {
  const id = nextHistoryId++;
  const current =
    window.history.state && typeof window.history.state === 'object'
      ? (window.history.state as Record<string, unknown>)
      : {};
  const next = { ...current, [HISTORY_KEY]: id };
  try {
    if (HISTORY_KEY in current) window.history.replaceState(next, '', window.location.href);
    else window.history.pushState(next, '', window.location.href);
  } catch {
    // Restricted history environments (opaque origins) skip back-button integration.
  }
  return id;
}

export function popFullscreenHistory(id: number): void {
  if (!hasFullscreenHistory(id)) return;
  try {
    window.history.back();
  } catch {
    // Ignore history navigation errors in non-browser environments.
  }
}

export function clearFullscreenHistoryMarker(id: number): void {
  if (!hasFullscreenHistory(id)) return;
  const current =
    window.history.state && typeof window.history.state === 'object'
      ? { ...(window.history.state as Record<string, unknown>) }
      : {};
  delete current[HISTORY_KEY];
  try {
    window.history.replaceState(current, '', window.location.href);
  } catch {
    // Ignore history cleanup errors on unmount.
  }
}
