import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent } from 'react';
import { CommandsInbox } from '../../features/commands-inbox/CommandsInbox';
import { openConversation } from '../../features/build-chat/conversation';
import { Icon } from '../../components/Icon';
import { GlassButton, GlassOrb, GlassTag } from '../../components/glass';
import { gameTagColor } from '../../components/glass/game-tag-colors';
import { Cover } from './Cover';
import { DisplayImage } from './DisplayImage';
import { Ambient } from './Ambient';
import { CogGlyph } from './CogGlyph';
import { CogTools } from '../../features/game-menu/family/GameTools';
import { GameTrailer } from './GameTrailer';
import { gameGenres, gameTags, genreIcon, tagArtwork, type GameSummary } from './types';
import { STATIC_STEPS } from '../new/options';

type DetailTag = { key: string; label: string; color: string };
type DetailStats = { played?: string; rating?: number; version?: string; plays?: string };

const genreKeys = new Set(STATIC_STEPS.genre.options.map(({ id }) => id));
const playModeKeys = new Set(['coop', 'versus', 'online', 'bots', 'pass']);

const tagPalette = ['red', 'orange', 'yellow', 'green', 'aqua', 'blue', 'purple'].map((name) => `var(--${name}-b)`);
const spotlightControls = '.games-close, .games-spotlight-actions > button, .mf-tiles > button';

function handleSpotlightControls(event: KeyboardEvent<HTMLElement>) {
  const { key, target, currentTarget } = event;
  if (event.defaultPrevented || !(target instanceof HTMLButtonElement) || !currentTarget.contains(target)) return;
  if (!target.matches(spotlightControls)) return;

  if (key === 'Enter') {
    // These buttons use native clicks or the gamepad's click fallback, so spatial navigation must leave Enter alone.
    event.stopPropagation();
    return;
  }
  const step = key === 'ArrowRight' || key === 'ArrowDown' ? 1 : key === 'ArrowLeft' || key === 'ArrowUp' ? -1 : 0;
  if (!step) return;

  const buttons = [...currentTarget.querySelectorAll<HTMLButtonElement>(spotlightControls)].filter(
    (button) => !button.disabled,
  );
  const index = buttons.indexOf(target);
  if (index < 0) return;
  event.preventDefault();
  event.stopPropagation();
  buttons[index + step]?.focus();
}

function tagColor(key: string): string {
  const known = gameTagColor(key);
  if (known) return known;
  const index = [...key].reduce((value, character) => (value * 31 + character.charCodeAt(0)) % tagPalette.length, 7);
  return tagPalette[index]!;
}

function formatCount(value: number): string {
  if (value < 1000) return String(value);
  if (value < 1_000_000) return `${Number((value / 1000).toFixed(1))}k`;
  return `${Number((value / 1_000_000).toFixed(1))}M`;
}

/** The detail view shows the same rows for every game; only where the data comes from differs. */
export function detailOf(game: GameSummary): { description?: string; tags: DetailTag[]; stats: DetailStats } {
  const curated = game.showcase;
  const publishedTags = gameTags(game);
  const showcaseOnly = game.id.startsWith('showcase:');
  const genres = new Set(gameGenres(game).map((name) => name.trim().toLowerCase()));
  // Solo and multiplayer lead, then genre, then the other play modes, then style; a tag whose key is already
  // shown is dropped (#1287).
  const rank = ({ key, label }: DetailTag) =>
    key === 'solo'
      ? 0
      : key === 'party'
        ? 1
        : genreKeys.has(key) || genres.has(label.trim().toLowerCase())
          ? 2
          : playModeKeys.has(key)
            ? 3
            : 4;
  const ordered = (tags: DetailTag[]) =>
    [...tags]
      .sort((a, b) => rank(a) - rank(b))
      .filter((tag, index, all) => all.findIndex(({ key }) => key === tag.key) === index);
  return {
    description: game.tagline ?? curated?.tagline,
    tags: ordered(
      game.tags !== undefined || !curated
        ? publishedTags.map((name) => {
            const key = genreIcon(name);
            const label = name === name.toLowerCase() ? name.charAt(0).toUpperCase() + name.slice(1) : name;
            return { key, label, color: tagColor(key) };
          })
        : curated.displayTags.map(({ key, label, color }) => ({
            key: label.toLowerCase() === 'multiplayer' ? 'party' : key,
            label,
            color,
          })),
    ),
    stats: {
      played: showcaseOnly ? curated?.played || undefined : undefined,
      rating: showcaseOnly ? (curated?.rating ?? undefined) : undefined,
      version: game.stats?.version ?? (showcaseOnly ? curated?.version || undefined : undefined),
      plays:
        game.stats?.plays === undefined
          ? showcaseOnly
            ? curated?.plays || undefined
            : undefined
          : formatCount(game.stats.plays),
    },
  };
}

export function GameDetail({
  game,
  onPlay,
  onEdit,
  onReviewScores,
  editLoading = false,
  canManage = false,
  onClose,
  sharedCover,
  onInitialContentSettled,
  initialContentKey,
}: {
  game: GameSummary;
  sharedCover?: boolean;
  onPlay(): void;
  onEdit?(): void;
  onReviewScores?(): void;
  /** The editor is loading behind this list: every action waits so none can abandon the hold. */
  editLoading?: boolean;
  /** Whether the viewer may open the cog (Activity, Versions, and Access for the owner). */
  canManage?: boolean;
  onInitialContentSettled?(): void;
  initialContentKey?: string;
  onClose(): void;
}) {
  const close = useRef<HTMLButtonElement>(null);
  const { description, tags, stats } = detailOf(game);
  const meta = stats.version && `v${stats.version}`;
  const edit = Boolean(onEdit && game.canEdit !== false);
  const hasManagementTools = Boolean((game.canManageAccess || game.canManageRelease) && canManage);
  const settings = hasManagementTools || Boolean(onReviewScores);
  const cog = useRef<HTMLButtonElement>(null);
  const [cogOpen, setCogOpen] = useState(false);
  useEffect(() => setCogOpen(false), [game.id]);
  useLayoutEffect(() => close.current?.focus({ preventScroll: true }), [game.id]);
  return (
    <section
      className="games-spotlight"
      aria-live="polite"
      aria-label={`${game.title} spotlight`}
      onKeyDown={(event) => {
        // A dialog portalled out of a cog tool (rollback, ticket) closes itself; the spotlight stays.
        if (event.key === 'Escape' && !event.defaultPrevented && event.currentTarget.contains(event.target as Node)) {
          event.preventDefault();
          onClose();
        } else if (onReviewScores && !editLoading) {
          handleSpotlightControls(event);
        }
      }}
    >
      <Ambient game={game} />
      <div className="games-spotlight-media">
        <span className="game-cover" data-coming-soon={game.releaseState === 'coming_soon' || undefined}>
          {sharedCover ? (
            <span data-cover-slot />
          ) : game.trailerUrl ? (
            <GameTrailer game={game} />
          ) : (
            <Cover game={game} hero />
          )}
          {!game.trailerUrl && !game.logoInArt && game.logoUrl && (
            <DisplayImage
              className="game-logo"
              src={game.logoUrl}
              image={game.logoImage}
              sizes="(max-width: 600px) 80vw, 560px"
              priority
              keepShown
            />
          )}
          {game.releaseState === 'coming_soon' && <span className="game-new-badge">Coming soon</span>}
        </span>
      </div>
      <GlassOrb ref={close} className="games-close" aria-label="Close game" onClick={onClose}>
        <Icon name="close" />
      </GlassOrb>
      <div className="games-spotlight-copy">
        <div className="games-title-row">
          <h1>{game.title}</h1>
          {stats.plays && (
            <GlassTag className="games-plays-pill">
              <Icon name="play" />
              {stats.plays} plays
            </GlassTag>
          )}
        </div>
        {game.creatorName && <p className="games-detail-meta">{game.creatorName}</p>}
        {meta && <p className="games-detail-meta">{meta}</p>}
        {description && <p className="games-tagline">{description}</p>}
        {tags.length > 0 && (
          <ul className="games-detail-tags" aria-label="Tags">
            {tags.map((tag, index) => (
              <li key={`${tag.key}:${index}`} style={{ '--tag-color': tag.color } as CSSProperties}>
                <Icon name={tagArtwork(tag.key)} />
                <span>{tag.label}</span>
              </li>
            ))}
          </ul>
        )}
        <div className="games-spotlight-actions" data-buttons={1 + Number(edit) + Number(settings)}>
          <GlassButton
            tone="go"
            size="lg"
            className="games-play"
            aria-label={`Play ${game.title}`}
            onClick={onPlay}
            disabled={editLoading || game.canPlay === false}
          >
            <svg viewBox="0 0 24 24" width="28" height="28" aria-hidden="true">
              <path d="M8 5.5v13l11-6.5z" fill="currentColor" />
            </svg>
          </GlassButton>
          {edit && (
            <GlassButton
              tone="glassy"
              accent="create"
              size="lg"
              className="games-edit"
              aria-label="Edit"
              onClick={onEdit}
              disabled={editLoading}
              aria-busy={editLoading}
            >
              <Icon name="edit" />
            </GlassButton>
          )}
          {settings && (
            <GlassOrb
              ref={cog}
              className="games-settings"
              aria-label={`${game.title} settings`}
              aria-expanded={cogOpen}
              onClick={() => setCogOpen((open) => !open)}
              disabled={editLoading}
            >
              <CogGlyph />
            </GlassOrb>
          )}
        </div>
        {settings && cogOpen ? (
          <CogTools
            key={game.id}
            game={{
              id: game.id,
              ownerId: game.ownerId,
              version: stats.version,
              canManageAccess: game.canManageAccess,
            }}
            canManage={hasManagementTools}
            onReviewScores={editLoading ? undefined : onReviewScores}
            onEscape={() => {
              setCogOpen(false);
              cog.current?.focus();
            }}
          />
        ) : null}
        {/* Decisions sit under the actions so Play and Edit keep their place however many are waiting. */}
        {!game.id.startsWith('showcase:') && (
          <CommandsInbox
            gameId={game.id}
            slug={game.slug}
            onOpenJob={openConversation}
            onInitialSettled={onInitialContentSettled}
            initialSelectionKey={initialContentKey}
          />
        )}
      </div>
    </section>
  );
}

/** The opened game's ring takes its leading tag's colour. */
export function gameAccent(game: GameSummary): string {
  return detailOf(game).tags[0]?.color ?? 'var(--green-b)';
}
