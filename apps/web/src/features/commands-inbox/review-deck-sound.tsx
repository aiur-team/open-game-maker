import { useCallback, useRef, useState } from 'react';
import type { GameCommand } from '@ogm/contracts';
import { apiResourceCredentials, apiResourceUrl } from '../../lib/api/origin';
import { mediaKindOf } from './review';

export function soundOf(card: GameCommand['options'][number]): string | undefined {
  if (card.playable !== undefined) return undefined;
  if (card.audio !== undefined) return card.audio.url;
  return card.media !== undefined && mediaKindOf(card.media) === 'audio' ? card.media.url : undefined;
}

export function prefersReducedMotion(): boolean {
  return typeof window.matchMedia !== 'function' || window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

// Reuse the audio element so a phone browser can start each card after a gesture has played the first one.
export function useDeckSound() {
  const ref = useRef<HTMLAudioElement>(null);
  const [playing, setPlaying] = useState(false);
  const [src, setSrc] = useState<string>();
  const load = useCallback((url: string): HTMLAudioElement | null => {
    const element = ref.current;
    const source = apiResourceUrl(url);
    if (element !== null && element.getAttribute('src') !== source) {
      element.crossOrigin = apiResourceCredentials(source) ?? null;
      element.setAttribute('src', source);
      setSrc(url);
    }
    return element;
  }, []);
  const play = useCallback(
    (url: string) => {
      const element = load(url);
      if (element !== null && element.paused) start(element);
    },
    [load],
  );
  const replay = useCallback(
    (url: string) => {
      const element = load(url);
      if (element === null) return;
      element.currentTime = 0;
      start(element);
    },
    [load],
  );
  const stop = useCallback(() => ref.current?.pause(), []);
  const element = (
    <audio
      onEnded={() => setPlaying(false)}
      onPause={() => setPlaying(false)}
      onPlay={() => setPlaying(true)}
      preload="auto"
      ref={ref}
    />
  );
  return { element, playing, src, play, replay, stop };
}

function start(element: HTMLAudioElement): void {
  try {
    void element.play()?.catch(() => undefined);
  } catch {
    // jsdom has no media engine.
  }
}
