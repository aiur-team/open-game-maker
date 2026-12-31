import { createContext, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { GlassScrollParallax } from '../../components/glass';
import { preloadDisplayImage } from './DisplayImage';
import { Cover } from './Cover';
import { holdCoverStill } from './coverStill';
import { GameTrailer } from './GameTrailer';
import type { GameSummary } from './types';

export const GameSpotlightActive = createContext(true);
export const GameCoverFailed = createContext(false);

// The cover stays mounted while its slot moves between the tile and the spotlight.
export function GameCell({
  game,
  selected,
  playTrailer = true,
  openId = null,
  eager = false,
  spotlightHost = null,
  tile,
  spotlight,
}: {
  game: GameSummary;
  selected: boolean;
  playTrailer?: boolean;
  /** The game that is open now, if any: a panel fading out waits for that game's art. */
  openId?: string | null;
  eager?: boolean;
  /** In landscape, portals the fixed spotlight outside the scrolling rail so iOS Safari does not clip it. */
  spotlightHost?: HTMLElement | null;
  tile: ReactNode;
  spotlight: ReactNode;
}) {
  if (selected) {
    preloadDisplayImage(game.coverImage, game.coverUrl, '(max-width: 600px) 85vw, (max-width: 1000px) 50vw, 640px');
    preloadDisplayImage(game.logoImage, game.logoUrl, '(max-width: 600px) 80vw, 560px');
  }
  const cell = useRef<HTMLDivElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const lastSpotlight = useRef<ReactNode>(null);
  const [exiting, setExiting] = useState(false);
  const [coverReturning, setCoverReturning] = useState(false);
  const [failedCover, setFailedCover] = useState<string | null>(null);
  const coverFailed = Boolean(game.coverUrl && failedCover === game.coverUrl);
  const trailerActive = selected && playTrailer;
  const [showTrailer, setShowTrailer] = useState(trailerActive);
  const wasSelected = useRef(selected);
  const previousSize = useRef<{ width: number; height: number } | null>(null);
  const [host] = useState(() => document.createElement('span'));
  host.className = 'game-cover-host';
  const closing = !selected && (wasSelected.current || exiting);
  useLayoutEffect(() => {
    if (selected && !wasSelected.current) setShowTrailer(false);
    if (selected) lastSpotlight.current = spotlight;
    const current = cell.current;
    const activePanel = panel.current;
    // A closing spotlight stays mounted for its exit animation and may reopen before unmounting.
    if (selected && !wasSelected.current)
      (activePanel ?? current)?.querySelector<HTMLButtonElement>('.games-close')?.focus({ preventScroll: true });
    const slot = selected
      ? activePanel?.querySelector('[data-cover-slot]')
      : current?.querySelector('.game-cell-tile [data-cover-slot]');
    const leaving = wasSelected.current && !selected;
    const layer = leaving ? activePanel : null;
    // A panel still fixed in place is being replaced by the next game's panel, directly underneath it.
    const replaced = layer ? getComputedStyle(layer).position === 'fixed' : false;
    if (selected) activePanel?.querySelector('[data-cover-still]')?.remove();
    slot?.appendChild(host);
    // A cover that never loaded has nothing to hold: the panel before it stays instead.
    const art = host.querySelector('img');
    const shown = !art || art.complete || art.naturalWidth > 0;
    if (layer && replaced && shown) holdCoverStill(layer, host, showTrailer ? game.trailerUrl : null);
    if (current && layer && !replaced && previousSize.current) {
      const next = current.getBoundingClientRect();
      const old = previousSize.current;
      if (old.width && old.height) {
        layer.style.width = `${old.width}px`;
        layer.style.height = `${old.height}px`;
        layer.style.transform = `scale(${next.width / old.width}, ${next.height / old.height})`;
      }
    }
    if (current && selected) {
      previousSize.current = { width: current.offsetWidth, height: current.offsetHeight };
    }
    if (wasSelected.current && !selected) setExiting(true);
    wasSelected.current = selected;
  });
  useEffect(() => {
    if (selected) {
      setCoverReturning(false);
      return;
    }
    // The parent starts the cover glide in a layout effect. The outgoing panel can disappear before it finishes.
    const animations = host.getAnimations?.() ?? [];
    if (animations.length === 0) return;
    setCoverReturning(true);
    let cancelled = false;
    void Promise.allSettled(animations.map((animation) => animation.finished)).then(() => {
      if (!cancelled) setCoverReturning(false);
    });
    return () => {
      cancelled = true;
    };
  }, [host, selected]);
  useEffect(() => {
    if (selected || !exiting) return;
    const layer = panel.current;
    // Only a panel holding its art may sit over another open game, and only while a game is open.
    const held = Boolean(layer?.querySelector('[data-cover-still]'));
    if (held !== Boolean(openId) || window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      setExiting(false);
      return;
    }
    // The outgoing panel stays opaque until the open game's art has loaded, then fades.
    const incomingRoot = spotlightHost ?? cell.current?.parentElement;
    const incoming = held
      ? incomingRoot?.querySelector<HTMLImageElement>(
          '.game-cell-spotlight:not(.game-cell-exiting) [data-cover-slot] img.game-cover-image:not(.is-held)',
        )
      : null;
    let timer: number | undefined;
    let limit: number | undefined;
    const fade = () => {
      window.clearTimeout(limit);
      window.clearTimeout(timer);
      delete layer?.dataset.waiting;
      timer = window.setTimeout(() => setExiting(false), 300);
    };
    if (!incoming || incoming.complete) fade();
    else {
      if (layer) layer.dataset.waiting = '';
      incoming.addEventListener('load', fade, { once: true });
      incoming.addEventListener('error', fade, { once: true });
      // The old buttons are inert, so a stalled image must not leave them covering the new game's.
      limit = window.setTimeout(fade, 3000);
    }
    return () => {
      window.clearTimeout(timer);
      window.clearTimeout(limit);
      incoming?.removeEventListener('load', fade);
      incoming?.removeEventListener('error', fade);
      delete layer?.dataset.waiting;
    };
  }, [selected, exiting, openId, spotlightHost]);
  useEffect(() => {
    if (!game.trailerUrl) return;
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const timer = window.setTimeout(() => setShowTrailer(trailerActive), reduced ? 0 : 300);
    return () => window.clearTimeout(timer);
  }, [game.trailerUrl, trailerActive]);
  const spotlightLayer = (selected || closing) && (
    <div
      ref={panel}
      data-spotlight-game-id={game.id}
      className={selected ? 'game-cell-spotlight' : 'game-cell-spotlight game-cell-exiting'}
      aria-hidden={!selected || undefined}
      inert={!selected}
    >
      <GameSpotlightActive value={selected}>{selected ? spotlight : lastSpotlight.current}</GameSpotlightActive>
    </div>
  );
  return (
    <div ref={cell} role="gridcell" data-game-id={game.id} className={selected ? 'is-selected' : undefined}>
      <GlassScrollParallax
        // The shared cover must keep the geometry measured for its return glide.
        enabled={!selected && !closing && !coverReturning}
        className="game-cell-tile"
        aria-hidden={selected || undefined}
        inert={selected}
      >
        <GameCoverFailed value={coverFailed}>{tile}</GameCoverFailed>
      </GlassScrollParallax>
      {spotlightLayer && (spotlightHost ? createPortal(spotlightLayer, spotlightHost) : spotlightLayer)}
      {createPortal(
        <>
          <Cover game={game} hero={selected} eager={eager} onError={() => setFailedCover(game.coverUrl ?? null)} />
          {game.trailerUrl && trailerActive && showTrailer && (
            <span className={`game-trailer-layer${selected ? '' : ' is-closing'}`}>
              <GameTrailer game={game} transparentPoster />
            </span>
          )}
        </>,
        host,
      )}
    </div>
  );
}
