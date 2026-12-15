import { useLayoutEffect, useRef } from 'react';
import './games-backdrop.css';

const origins = [
  { x: -22, y: -17, angle: -12 },
  { x: 22, y: -12, angle: 12 },
  { x: 0, y: 21, angle: -8 },
];
let heldFrames: Keyframe[] | undefined;

function frame(index: number, varied: boolean): Keyframe {
  const origin = origins[index]!;
  const offset = (amount: number) => (varied ? (Math.random() * 2 - 1) * amount : 0);
  return {
    transform: `translate(${origin.x + offset(12)}%, ${origin.y + offset(12)}%) rotate(${origin.angle + offset(25)}deg) scale(${1 + offset(0.08)})`,
    filter: `hue-rotate(${offset(20)}deg)`,
  };
}

export function GamesBackdrop({ paused = false }: { paused?: boolean } = {}) {
  const root = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const backdrop = root.current;
    const container = backdrop?.parentElement;
    if (!backdrop || !container) return;
    const media = window.matchMedia?.('(prefers-reduced-motion: reduce)');
    const canPlay = () =>
      !paused && !container.querySelector('.games-screen.is-open') && !document.hidden && !media?.matches;
    let disposed = false;
    const elements = [...backdrop.querySelectorAll('span')];
    const layers = elements.map((element, index) => {
      let previous = heldFrames?.[index] ?? frame(index, false);
      let animation: Animation | undefined;
      const step = () => {
        if (disposed || typeof element.animate !== 'function') return;
        const next = frame(index, true);
        const finished = animation;
        animation = element.animate([previous, next], {
          duration: 75_000 + Math.random() * 45_000,
          easing: 'ease-in-out',
          fill: 'forwards',
        });
        finished?.cancel();
        previous = next;
        animation.onfinish = step;
        if (!canPlay()) animation.pause();
      };
      step();
      return () => animation;
    });
    let lastPlaying: boolean | undefined;
    const sync = () => {
      const playing = canPlay();
      if (playing === lastPlaying) return;
      lastPlaying = playing;
      backdrop.dataset.paused = String(!playing);
      for (const layer of layers) {
        const animation = layer();
        if (playing) animation?.play();
        else animation?.pause();
      }
    };
    const observer = new MutationObserver((changes) => {
      if (
        changes.some(
          (change) =>
            (change.type === 'childList' && change.target === container) ||
            (change.type === 'attributes' &&
              ((change.target instanceof Element && change.target.classList.contains('games-screen')) ||
                change.oldValue?.split(' ').includes('games-screen'))),
        )
      )
        sync();
    });
    observer.observe(container, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['class'],
      attributeOldValue: true,
    });
    document.addEventListener('visibilitychange', sync);
    media?.addEventListener?.('change', sync);
    sync();
    return () => {
      disposed = true;
      heldFrames = elements.map((element, index) => {
        const style = getComputedStyle(element);
        return style.transform ? { transform: style.transform, filter: style.filter || 'none' } : frame(index, false);
      });
      observer.disconnect();
      document.removeEventListener('visibilitychange', sync);
      media?.removeEventListener?.('change', sync);
      for (const layer of layers) layer()?.cancel();
    };
  }, [paused]);

  return (
    <div ref={root} className="games-backdrop" aria-hidden="true" data-gm-overlay-allowed>
      <span />
      <span />
      <span />
    </div>
  );
}
