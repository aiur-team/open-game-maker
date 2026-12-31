import { useEffect, useRef, useState, useSyncExternalStore, type RefObject } from 'react';
import { useCardDrag } from './card-drag';
import { cancelGlides } from './flip';
import './card-drag.css';

const landscapeQuery = '(orientation: landscape)';

function subscribeLandscape(callback: () => void): () => void {
  if (typeof window.matchMedia !== 'function') return () => {};
  const media = window.matchMedia(landscapeQuery);
  media.addEventListener?.('change', callback);
  return () => media.removeEventListener?.('change', callback);
}

function landscapeSnapshot(): boolean {
  return typeof window.matchMedia === 'function' && window.matchMedia(landscapeQuery).matches;
}

// Safari can skip painting a fixed panel after rotation or app resume; a single frame nudge invalidates its layer.
export function repaintSpotlight(root: HTMLElement | null): () => void {
  const panel =
    root?.querySelector<HTMLElement>('.game-cell-spotlight:not(.game-cell-exiting) .games-spotlight') ??
    root?.querySelector<HTMLElement>('.game-cell-spotlight:not(.game-cell-exiting)');
  if (!panel) return () => {};
  panel.style.transform = 'translateZ(0)';
  void panel.offsetHeight;
  let frame: number | undefined;
  const clear = () => {
    panel.style.transform = '';
  };
  if (typeof window.requestAnimationFrame === 'function') {
    frame = window.requestAnimationFrame(clear);
    return () => {
      if (frame !== undefined) window.cancelAnimationFrame(frame);
      clear();
    };
  }
  clear();
  return () => {};
}

export function useSpotlightRepaint(
  rootRef: RefObject<HTMLElement | null>,
  selectedId: string | null,
  landscape: boolean,
): void {
  const previousLandscape = useRef(landscape);
  useEffect(() => {
    if (!selectedId) {
      previousLandscape.current = landscape;
      return;
    }
    let cleanup = () => {};
    const repaint = () => {
      cancelGlides();
      cleanup();
      cleanup = repaintSpotlight(rootRef.current);
    };
    if (previousLandscape.current !== landscape) repaint();
    previousLandscape.current = landscape;
    const onVisibility = () => {
      if (document.visibilityState === 'visible') repaint();
    };
    window.addEventListener('orientationchange', repaint);
    window.addEventListener('pageshow', repaint);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      cleanup();
      window.removeEventListener('orientationchange', repaint);
      window.removeEventListener('pageshow', repaint);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [rootRef, selectedId, landscape]);
}

export function useSpotlightStage(selectedId: string | null) {
  const landscape = useSyncExternalStore(subscribeLandscape, landscapeSnapshot, () => false);
  const screenRef = useRef<HTMLDivElement>(null);
  const [spotlightHost, setSpotlightHost] = useState<HTMLDivElement | null>(null);
  useSpotlightRepaint(screenRef, selectedId, landscape);
  useCardDrag(screenRef);
  return { landscape, screenRef, spotlightHost: landscape && selectedId ? spotlightHost : null, setSpotlightHost };
}
