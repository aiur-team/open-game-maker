import { DisplayImage } from './DisplayImage';
import type { CSSProperties } from 'react';
import { Icon } from '../../components/Icon';
import { GlassTag } from '../../components/glass';
import { gameTagColor } from '../../components/glass/game-tag-colors';
import { Cover } from './Cover';
import { tiltHandlers } from './tilt';
import { gameGenres, genreIcon, tagArtwork, type GameSummary, type JobView } from './types';

const playerTags = new Set(['solo', 'multiplayer', 'coop', 'co-op 2', 'versus', 'versus 2', 'online']);

type TileProps = {
  game: GameSummary;
  sharedCover?: boolean;
  /** On the first screen: its art loads first. */
  eager?: boolean;
  selected: boolean;
  tabIndex: number;
  onClick(): void;
  onFocus(): void;
};

export function Tile({ game, selected, tabIndex, onClick, onFocus, sharedCover, eager }: TileProps) {
  const unavailable = game.creationStatus === 'creating' || game.creationStatus === 'failed';
  const comingSoon = game.releaseState === 'coming_soon';
  const statusLabel = game.creationStatus === 'creating' ? 'Creating' : 'Setup failed';
  const score = game.bestScore;
  const scoreLabel = score ? `${score.title} ${score.value.toLocaleString()}${score.unit === 'ms' ? ' ms' : ''}` : '';
  const scoreTag =
    score && !comingSoon && !unavailable ? <GlassTag data-best-score={score.value}>{scoreLabel}</GlassTag> : null;
  const accessibleName = comingSoon
    ? `${game.title}: Coming soon`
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
        className="game-tile showcase-tile"
        aria-label={`${unavailable || comingSoon ? accessibleName : `${game.title}: ${game.showcase.tagline}`}${game.demo ? ', Demo' : ''}${scoreTag ? `, ${scoreLabel}` : ''}`}
        aria-pressed={selected}
        disabled={unavailable && !comingSoon}
        tabIndex={tabIndex}
        onClick={onClick}
        onFocus={onFocus}
        {...tiltHandlers}
      >
        <span className="game-cover" data-coming-soon={comingSoon || undefined}>
          {game.demo && <GlassTag className="game-demo-pill">Demo</GlassTag>}
          {sharedCover ? <span data-cover-slot /> : <Cover game={game} eager={eager} />}
          {unavailable && (
            <span className="game-building-chip">
              {game.creationStatus === 'creating' ? 'Creating…' : 'Setup failed'}
            </span>
          )}
          {comingSoon ? (
            <span className="game-new-badge">Coming soon</span>
          ) : (
            game.showcase.badge && <span className="game-new-badge">{game.showcase.badge}</span>
          )}
          {!game.logoInArt && game.logoUrl && (
            <DisplayImage
              className="game-logo"
              src={game.logoUrl}
              image={game.logoImage}
              sizes="(max-width: 600px) 80vw, 560px"
              priority={eager}
              keepShown
            />
          )}
          <span className="game-tile-meta">
            {!game.logoInArt && !game.logoUrl && (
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
            {scoreTag}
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
      className="game-tile"
      aria-label={`${label}${game.demo ? ', Demo' : ''}${scoreTag ? `, ${scoreLabel}` : ''}`}
      aria-description={comingSoon ? undefined : typeof rating === 'number' ? `Rating ${rating}` : 'New'}
      aria-pressed={selected}
      disabled={unavailable && !comingSoon}
      tabIndex={tabIndex}
      onClick={onClick}
      onFocus={onFocus}
      {...tiltHandlers}
    >
      <span className="game-cover" data-coming-soon={comingSoon || undefined}>
        {game.demo && <GlassTag className="game-demo-pill">Demo</GlassTag>}
        {sharedCover ? <span data-cover-slot /> : <Cover game={game} eager={eager} />}
        {unavailable && (
          <span className="game-building-chip">
            {game.creationStatus === 'creating' ? 'Creating…' : 'Setup failed'}
          </span>
        )}
        {comingSoon ? (
          <span className="game-new-badge">Coming soon</span>
        ) : (
          <span className="game-new-badge">{typeof rating === 'number' ? `★ ${rating}` : 'New'}</span>
        )}
        {!game.logoInArt && game.logoUrl && (
          <DisplayImage
            className="game-logo"
            src={game.logoUrl}
            image={game.logoImage}
            sizes="(max-width: 600px) 80vw, 560px"
            priority={eager}
            keepShown
          />
        )}
        <span className="game-tile-meta">
          {!game.logoInArt && !game.logoUrl && game.coverUrl && <strong>{game.title}</strong>}
          {scoreTag}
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
