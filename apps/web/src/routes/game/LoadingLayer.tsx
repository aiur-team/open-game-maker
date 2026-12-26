import { useEffect, useState } from 'react';
import { VIEWPORTS, type ViewportId } from '@ogm/contracts/browser';

import { GlassProgress, GlassToast } from '../../components/glass';
import type { GameFrameState } from '../../features/editor/frame';
import { useLocalNetworkWords } from '../../features/live-preview/local-network';
import { apiMediaProps, apiOrigin, apiResourceUrl, apiUrl, assetOrigin } from '../../lib/api/origin';
import { Cover } from '../games/Cover';
import { DisplayImage as ResponsiveImage } from '../games/DisplayImage';
import type { DisplayImage, GameSummary } from '../games/types';
import { CreationForge } from './CreationForge';
import './game-still.css';
import './loading-note.css';

export type LoadingGame = {
  title: string;
  releaseState?: GameSummary['releaseState'];
  coverUrl?: string | null;
  logoUrl?: string | null;
  logoInArt?: boolean;
  logoStatus?: GameSummary['logoStatus'];
  loadingUrls?: { portrait?: string; landscape: string };
  loadingImages?: { portrait?: DisplayImage; landscape: DisplayImage };
  slotImages?: { loading?: Partial<Record<ViewportId, DisplayImage>> };
  coverImage?: DisplayImage | null;
  logoImage?: DisplayImage | null;
};
type LayerPhase = 'visible' | 'leaving' | 'removed';

const FADE_MS = 220;
/** The start of the bar belongs to the app: a game can report its own load only once its code is here. */
const OPENING_SHARE = 0.25;

export function LoadingLayer({
  game,
  gameId,
  buildId,
  opening,
  load,
  firstFrame,
  metadataReady = true,
  comingSoon = false,
  forging = false,
}: {
  game: LoadingGame;
  gameId?: string;
  buildId?: string;
  opening?: GameFrameState['opening'];
  load?: GameFrameState['load'];
  firstFrame?: boolean;
  metadataReady?: boolean;
  /** The editor view of a game with no editor yet: the coming-soon look, held, with no progress bar. */
  comingSoon?: boolean;
  /** A game still being created shows the forge above the badge. */
  forging?: boolean;
}) {
  const done = load?.done === true && firstFrame === true;
  const note = useLocalNetworkWords(!comingSoon && !done);
  const [phase, setPhase] = useState<LayerPhase>('visible');
  const [painted, setPainted] = useState(false);
  const [artStatus, setArtStatus] = useState<'pending' | 'ready' | 'error'>('pending');
  const art = loadingArt(game);
  const artKey = Object.entries(art)
    .map(([viewport, entry]) => `${viewport}:${entry.url ?? entry.image?.sources.webp[0]?.path ?? ''}`)
    .join('|');
  const [currentArtKey, setCurrentArtKey] = useState(artKey);
  if (currentArtKey !== artKey) {
    setCurrentArtKey(artKey);
    setArtStatus('pending');
  }
  /* Art with the title painted in is shown whole; a separate logo lets every shape crop the art edge to edge. */
  const cover = !game.logoInArt && fillsBothOrientations(art);
  /* Without loading art the blurred thumbnail is all there is to see, so the game always says which one it is. */
  const bare = artKey === '' || artStatus === 'error' || (note !== undefined && artStatus === 'pending');
  const marked = bare || (!game.logoInArt && (comingSoon || Boolean(game.logoUrl)));
  /* The art waits for the same answer as the game, so the bar and its note then show without it. */
  const neutral = !note && (!metadataReady || (artKey !== '' && (currentArtKey !== artKey || artStatus === 'pending')));

  useEffect(() => {
    if (!done) {
      setPainted(false);
      return;
    }
    let frame = requestAnimationFrame(() => {
      frame = requestAnimationFrame(() => setPainted(true));
    });
    return () => cancelAnimationFrame(frame);
  }, [done]);

  useEffect(() => {
    if (!done || !painted) {
      if (phase === 'removed' || phase === 'leaving') setPhase('visible');
      return;
    }
    if (phase === 'visible') {
      if (prefersReducedMotion()) setPhase('removed');
      else setPhase('leaving');
      return;
    }
    if (phase !== 'leaving') return;
    const timer = setTimeout(() => setPhase('removed'), FADE_MS);
    return () => clearTimeout(timer);
  }, [done, painted, phase]);

  if (done && phase === 'removed') return null;

  const percent = loadingPercent(opening, load);
  return (
    <div
      className={`game-loading-layer${cover ? ' is-cover' : ''}${neutral ? ' is-neutral' : ''}${done && phase === 'leaving' ? ' is-done' : ''}`}
      data-coming-soon={comingSoon || game.releaseState === 'coming_soon' || undefined}
    >
      {/* Art covers the whole layer, so the cover is fetched only while no art shows (#4272: 1.5 MB on a slow phone). */}
      <BlurredCover
        game={game}
        shown={artKey === '' || artStatus === 'error' || (artStatus === 'pending' && !neutral)}
      />
      {artKey !== '' && artStatus !== 'error' && (
        <>
          {cover ? null : <ResponsiveLoadingArt art={art} gameId={gameId} buildId={buildId} fill />}
          <ResponsiveLoadingArt art={art} gameId={gameId} buildId={buildId} onStatus={setArtStatus} />
        </>
      )}
      <div className="game-loading-glass">
        {marked ? (
          <div className="game-loading-logo-area">
            <GameMark game={game} />
          </div>
        ) : null}
        {comingSoon && forging ? <CreationForge /> : null}
        {comingSoon ? (
          <span className="game-new-badge game-loading-coming-soon">Coming soon</span>
        ) : (
          <>
            <GlassProgress className="game-loading-progress" label="Loading" value={percent} />
            {note ? <GlassToast className="game-loading-note">{note}</GlassToast> : null}
          </>
        )}
      </div>
    </div>
  );
}

/** What the app has received moves the bar first; the game's own progress then fills what is left of it. */
export function loadingPercent(opening: GameFrameState['opening'], load: GameFrameState['load']): number {
  const opened = OPENING_SHARE * (opening ?? 0);
  const loaded = load && load.total > 0 ? Math.min(1, Math.max(0, load.loaded / load.total)) : 0;
  return Math.round((opened + (1 - opened) * loaded) * 100);
}

/**
 * What stands in for a game that can't be shown: its logo over its blurred thumbnail (Kevin, issue 3834: "use logo +
 * thumbnail bg blurred, never just a title text").
 */
export function GameStill({ game }: { game: LoadingGame }) {
  return (
    <>
      <BlurredCover game={game} shown />
      <GameMark game={game} />
    </>
  );
}

function BlurredCover({ game, shown }: { game: LoadingGame; shown: boolean }) {
  return (
    <div className="game-loading-cover">
      {/* A cover without a picture draws the name itself. Here the name stands in front, not smeared behind. */}
      {shown ? <Cover game={{ ...game, logoInArt: true }} /> : null}
    </div>
  );
}

/** The game's logo, or its name as covers write it. */
function GameMark({ game }: { game: LoadingGame }) {
  if (!game.logoUrl)
    return game.title ? (
      <p className="game-loading-title" data-ogm-theme={game.coverUrl ? 'dark' : undefined}>
        {game.title}
      </p>
    ) : null;
  return (
    <ResponsiveImage
      className="game-loading-logo"
      src={game.logoUrl}
      image={game.logoImage}
      sizes="(max-width: 600px) 80vw, 560px"
      priority
    />
  );
}

function prefersReducedMotion(): boolean {
  return globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
}

// Older builds can have only the original, multi-megabyte PNG. The authenticated media proxy bounds that fallback.
function fallbackUrl(path: string, gameId?: string, buildId?: string): string | undefined {
  try {
    const url = new URL(path, window.location.origin);
    if (
      (url.origin === window.location.origin || url.origin === apiOrigin || url.origin === assetOrigin) &&
      url.pathname.startsWith('/api/v1/artifacts/media/d/') &&
      /\.(png|webp|avif)$/u.test(url.pathname)
    ) {
      url.searchParams.delete('ogm_pass');
      if (url.pathname.endsWith('.png')) url.searchParams.set('loadingPreview', '1');
      return apiUrl(`${url.pathname}${url.search}`);
    }
    const gamesOrigin = new URL(import.meta.env.VITE_GAMES_ORIGIN ?? 'http://127.0.0.1:10000').origin;
    if (url.origin !== gamesOrigin) return undefined;
    const scoped =
      /^\/(?:g\/([A-Za-z0-9_-]+)\/([A-Za-z0-9_-]+)|d\/([A-Za-z0-9_-]+)\/([A-Za-z0-9_-]+)\/[A-Za-z0-9_-]+)\/((?:media\/[A-Za-z0-9_./-]+|a\/[a-f0-9]{64})\.(?:png|webp|avif))$/u.exec(
        url.pathname,
      );
    const shared = /^\/a\/([a-f0-9]{64}\.(?:png|webp|avif))$/u.exec(url.pathname);
    const game = scoped?.[1] ?? scoped?.[3] ?? (shared ? gameId : undefined);
    const build = scoped?.[2] ?? scoped?.[4] ?? (shared ? buildId : undefined);
    const file = scoped?.[5] ?? (shared ? `a/${shared[1]}` : undefined);
    if (!game || !build || !file || file.split('/').some((part) => part === '.' || part === '..')) return undefined;
    const query = file.endsWith('.png') ? '?loadingPreview=1' : '';
    return apiUrl(`/api/v1/artifacts/media/d/${encodeURIComponent(game)}/${encodeURIComponent(build)}/${file}${query}`);
  } catch {
    return undefined;
  }
}

const EMPTY_ART = 'data:image/gif;base64,R0lGODlhAQABAAD/ACwAAAAAAQABAAACADs=';

type LoadingArt = Partial<Record<ViewportId, { image?: DisplayImage; url?: string }>>;

// Staged aspect variants win; an older build's portrait/landscape pair fills the shapes a build did not stage.
function loadingArt(game: LoadingGame): LoadingArt {
  const urls = game.loadingUrls;
  const legacy: LoadingArt = urls
    ? {
        ...(urls.portrait ? { 'phone-portrait': { image: game.loadingImages?.portrait, url: urls.portrait } } : {}),
        desktop: { image: game.loadingImages?.landscape, url: urls.landscape },
      }
    : {};
  const staged = Object.entries(game.slotImages?.loading ?? {}).flatMap(([viewport, image]) =>
    image ? [[viewport, { image }] as const] : [],
  );
  return { ...legacy, ...Object.fromEntries(staged) };
}

// First match wins, and the last bucket has no query, so every screen lands in exactly one shape.
const LOADING_BUCKETS: ReadonlyArray<readonly [ViewportId, string | undefined]> = [
  ['phone-portrait', '(max-width: 600px) and (orientation: portrait)'],
  ['tablet-portrait', '(orientation: portrait)'],
  ['desktop', '(min-width: 1440px)'],
  ['phone-landscape', '(max-width: 1000px)'],
  ['tablet-landscape', undefined],
];

const portraitShape = (id: ViewportId) => VIEWPORTS[id].height > VIEWPORTS[id].width;

/** Every screen shape then gets art of its own orientation, so cropping it to cover never loses half the picture. */
function fillsBothOrientations(art: LoadingArt): boolean {
  const staged = Object.keys(art) as ViewportId[];
  return staged.some(portraitShape) && staged.some((id) => !portraitShape(id));
}

/** The staged variant nearest a screen shape: same orientation first, then the closest reference size. */
export function closestLoadingVariant(target: ViewportId, staged: readonly ViewportId[]): ViewportId | undefined {
  const distance = (id: ViewportId) =>
    (portraitShape(id) === portraitShape(target) ? 0 : 100) +
    Math.abs(Math.log(VIEWPORTS[id].width / VIEWPORTS[target].width)) +
    Math.abs(Math.log(VIEWPORTS[id].height / VIEWPORTS[target].height));
  return [...staged].sort((a, b) => distance(a) - distance(b))[0];
}

function ResponsiveLoadingArt({
  art,
  gameId,
  buildId,
  onStatus,
  fill = false,
}: {
  art: LoadingArt;
  gameId?: string;
  buildId?: string;
  onStatus?: (status: 'ready' | 'error') => void;
  fill?: boolean;
}) {
  const staged = Object.keys(art) as ViewportId[];
  const set = (image: DisplayImage, format: 'avif' | 'webp' | 'png') =>
    image.sources[format].map(({ path, width }) => `${apiResourceUrl(path)} ${width}w`).join(', ');
  const portrait = art[closestLoadingVariant('phone-portrait', staged)!]!;
  // WebKit downloads this src as well as the <source> it picks (#4281), so it is the smallest WebP, never the PNG.
  const fallback =
    (portrait.url ? fallbackUrl(portrait.url, gameId, buildId) : portrait.image?.sources.webp[0]?.path) ?? EMPTY_ART;
  return (
    <picture className={fill ? 'game-loading-art-fill' : 'game-loading-art'} aria-hidden="true">
      {LOADING_BUCKETS.flatMap(([viewport, media]) => {
        const { image, url } = art[closestLoadingVariant(viewport, staged)!]!;
        const png = url ? fallbackUrl(url, gameId, buildId) : image && set(image, 'png');
        const type = url?.match(/\.(webp|avif)(?:\?|$)/u)?.[1] ?? 'png';
        return [
          ...(image
            ? (['avif', 'webp'] as const).map((format) => (
                <source
                  key={`${viewport}-${format}`}
                  media={media}
                  type={`image/${format}`}
                  srcSet={set(image, format)}
                  sizes="100vw"
                />
              ))
            : []),
          ...(png
            ? [<source key={`${viewport}-png`} media={media} type={`image/${type}`} srcSet={png} sizes="100vw" />]
            : []),
        ];
      })}
      <img
        {...apiMediaProps(fallback)}
        alt=""
        fetchPriority={fill ? undefined : 'high'}
        onLoad={() => onStatus?.('ready')}
        onError={() => onStatus?.('error')}
      />
    </picture>
  );
}
