import { useContext, useState, type CSSProperties } from 'react';
import { DisplayImage } from './DisplayImage';
import { Icon } from '../../components/Icon';
import { GlassTag } from '../../components/glass';
import { gameTagColor } from '../../components/glass/game-tag-colors';
import { Cover, hasCoverTitle } from './Cover';
import { GameCoverFailed } from './GameCell';
import { tiltHandlers } from './tilt';
import { useResumeCreation } from './useResumeCreation';
import './game-imported-pill.css';
import { gameGenres, genreIcon, isGameSetupIncomplete, tagArtwork, type GameSummary, type JobView } from './types';

const playerTags = new Set(['solo', 'multiplayer', 'coop', 'co-op 2', 'versus', 'versus 2', 'online']);

type TileProps = {
  game: GameSummary;
  sharedCover?: boolean;
  /** On the first screen: its art loads first. */
  eager?: boolean;
  canModerate?: boolean;
  /** The viewer owns the game: a tap on its failed setup continues creating it. */
  owned?: boolean;
  selected: boolean;
  tabIndex: number;
  onClick(): void;
  onFocus(): void;
};

export function TileLogo({
  game,
  eager,
  onError,
}: {
  game: GameSummary;
  eager?: boolean | 'low';
  onError?: () => void;
}) {
  if (game.logoInArt || !game.logoUrl) return null;
  return (
    <DisplayImage
      className="game-logo"
      src={game.logoUrl}
      image={game.logoImage}
      sizes="(max-width: 600px) 80vw, 560px"
      priority={eager}
      keepShown
      onError={onError}
    />
  );
}

export function Tile({
  game: listed,
  selected,
  tabIndex,
  onClick,
  onFocus,
  sharedCover,
  eager,
  canModerate,
  owned,
}: TileProps) {
  const { resuming, resume } = useResumeCreation(listed.id);
  const [failedLogo, setFailedLogo] = useState<string | null>(null);
  const [failedCover, setFailedCover] = useState<string | null>(null);
  const sharedCoverFailed = useContext(GameCoverFailed);
  const baseGame: GameSummary = resuming ? { ...listed, creationStatus: 'creating' } : listed;
  const logoFailed = Boolean(baseGame.logoUrl && failedLogo === baseGame.logoUrl);
  const coverFailed = sharedCoverFailed || Boolean(baseGame.coverUrl && failedCover === baseGame.coverUrl);
  const game: GameSummary =
    logoFailed || coverFailed
      ? {
          ...baseGame,
          ...(logoFailed ? { logoUrl: undefined, logoImage: undefined } : {}),
          ...(coverFailed
            ? { coverUrl: undefined, coverImage: undefined, slotImages: undefined, logoInArt: false }
            : {}),
        }
      : baseGame;
  const onLogoError = () => setFailedLogo(baseGame.logoUrl ?? null);
  const onCoverError = () => setFailedCover(baseGame.coverUrl ?? null);
  const resumable = Boolean(owned) && game.creationStatus === 'failed';
  const tap = () => {
    onClick();
    if (resumable) resume();
  };
  const unavailable = !game.delistedAt && isGameSetupIncomplete(game);
  const comingSoon = game.releaseState === 'coming_soon';
  const disabled = unavailable && !comingSoon && !canModerate && !resumable;
  const badge = game.delistedAt ? 'Delisted' : comingSoon ? 'Coming soon' : undefined;
  const statusLabel = game.creationStatus === 'creating' ? 'Creating' : 'Setup failed';
  const accessibleName = badge
    ? `${game.title}: ${badge}`
    : unavailable
      ? `${game.title}: ${statusLabel}`
      : game.tagline
        ? `${game.title}: ${game.tagline}`
        : game.title;
  if (game.showcase) {
    const tags = game.showcase.displayTags.filter((tag) => tag.kind === 'genre' || tag.kind === 'vibe').slice(0, 4);
    return (
      <button
        type="button"
        data-parallax-card
        className="game-tile showcase-tile"
        aria-label={`${unavailable || badge ? accessibleName : `${game.title}: ${game.showcase.tagline}`}${game.demo ? ', Demo' : ''}${game.imported ? ', Imported' : ''}`}
        aria-pressed={selected}
        disabled={disabled}
        tabIndex={tabIndex}
        onClick={tap}
        onFocus={onFocus}
        {...tiltHandlers}
      >
        <span className="game-cover" data-coming-soon={comingSoon || undefined}>
          {game.demo && <GlassTag className="game-demo-pill">Demo</GlassTag>}
          {game.imported && <GlassTag className="game-imported-pill">Imported</GlassTag>}
          {sharedCover ? <span data-cover-slot /> : <Cover game={game} eager={eager} onError={onCoverError} />}
          {unavailable && (
            <span className="game-building-chip">
              {game.creationStatus === 'creating' ? 'Creating…' : 'Setup failed'}
            </span>
          )}
          {badge ? (
            <span className="game-new-badge">{badge}</span>
          ) : (
            game.showcase.badge && <span className="game-new-badge">{game.showcase.badge}</span>
          )}
          <TileLogo game={game} eager={eager} onError={onLogoError} />
          <span className="game-tile-meta">
            {hasCoverTitle(game) && (
              <strong style={{ fontFamily: `'${game.showcase.font}', var(--display)`, color: game.showcase.color }}>
                {game.title}
              </strong>
            )}
            <span className="showcase-tile-row">
              <span className="game-tag-icons" aria-label={tags.map((tag) => tag.label).join(', ')}>
                {tags.map((tag) => (
                  <span key={tag.key} style={{ '--tag-color': tag.color } as CSSProperties}>
                    <Icon name={tagArtwork(tag.key)} />
                  </span>
                ))}
              </span>
              <span className="showcase-rating">{game.showcase.rating ? `★ ${game.showcase.rating}` : 'New'}</span>
            </span>
          </span>
        </span>
      </button>
    );
  }
  const publishedTags = (game.tags ?? []).filter((tag) => !playerTags.has(tag.trim().toLowerCase()));
  const tags = [
    ...new Map(
      [...gameGenres(game), ...(game.choices?.vibe ?? []), ...publishedTags].map((tag) => [
        tag.trim().toLowerCase(),
        tag,
      ]),
    ).values(),
  ].slice(0, 4);
  const label = accessibleName;
  const rating = game.stats?.rating;

  return (
    <button
      type="button"
      data-parallax-card
      className="game-tile"
      aria-label={`${label}${game.demo ? ', Demo' : ''}${game.imported ? ', Imported' : ''}`}
      aria-description={badge ? undefined : typeof rating === 'number' ? `Rating ${rating}` : 'New'}
      aria-pressed={selected}
      disabled={disabled}
      tabIndex={tabIndex}
      onClick={tap}
      onFocus={onFocus}
      {...tiltHandlers}
    >
      <span className="game-cover" data-coming-soon={comingSoon || undefined}>
        {game.demo && <GlassTag className="game-demo-pill">Demo</GlassTag>}
        {game.imported && <GlassTag className="game-imported-pill">Imported</GlassTag>}
        {sharedCover ? <span data-cover-slot /> : <Cover game={game} eager={eager} onError={onCoverError} />}
        {unavailable && (
          <span className="game-building-chip">
            {game.creationStatus === 'creating' ? 'Creating…' : 'Setup failed'}
          </span>
        )}
        {badge ? (
          <span className="game-new-badge">{badge}</span>
        ) : (
          <span className="game-new-badge">{typeof rating === 'number' ? `★ ${rating}` : 'New'}</span>
        )}
        <TileLogo game={game} eager={eager} onError={onLogoError} />
        <span className="game-tile-meta">
          {hasCoverTitle(game) && (game.coverUrl || (sharedCover && logoFailed)) && <strong>{game.title}</strong>}
          {tags.length > 0 && (
            <span className="game-tag-icons" aria-label={tags.join(', ')}>
              {tags.map((tag) => (
                <span
                  key={tag}
                  style={{ '--tag-color': gameTagColor(genreIcon(tag)) ?? 'var(--aqua-b)' } as CSSProperties}
                >
                  <Icon name={tagArtwork(genreIcon(tag))} />
                </span>
              ))}
            </span>
          )}
        </span>
      </span>
    </button>
  );
}

export function jobLabel(job: JobView): string {
  const words = job.friendlyState ?? job.stageText ?? job.state.replaceAll('_', ' ');
  return job.progressPercent == null ? words : `${words} ${job.progressPercent}%`;
}
