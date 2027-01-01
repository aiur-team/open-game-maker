import { apiMediaProps } from '../../lib/api/origin';
import { useLayoutEffect, useRef, useState, type CSSProperties } from 'react';
import { createPortal } from 'react-dom';
import { Icon } from '../../components/Icon';
import {
  closeFullscreenTrailer,
  GlassEditButton,
  GlassOrb,
  GlassPlayButton,
  GlassProgress,
  GlassTag,
} from '../../components/glass';
import { RetryLine } from './RetryLine';
import type { JobView } from './types';
import { useResumeCreation } from './useResumeCreation';
import { indexActiveJobs, useActiveJobs } from './useActiveJobs';
import { gameTagColor } from '../../components/glass/game-tag-colors';
import { Cover } from './Cover';
import { DisplayImage } from './DisplayImage';
import { Ambient } from './Ambient';
import { CogGlyph } from './CogGlyph';
import { CogTools } from '../../features/game-menu/family/GameTools';
import { DeckExportSheet } from '../../features/handheld-export/DeckExportSheet';
import { GameModerationActions } from './GameModerationActions';
import type { ModerationScope } from './useModerationDirectory';
import { ForkGameButton } from './ForkGameButton';
import { GameTrailer } from './GameTrailer';
import { RequestButton } from './RequestButton';
import { DetailTagIcon, PlaysIcon } from './DetailIcons';
import { gameGenres, gameTags, genreIcon, type GameSummary } from './types';
import { STATIC_STEPS } from '../new/options';
import './game-detail-board.css';

type DetailTag = { key: string; label: string; color: string };
type DetailStats = { played?: string; rating?: number; version?: string; plays?: string };

const genreKeys = new Set(STATIC_STEPS.genre.options.map(({ id }) => id));
const playModeKeys = new Set(['coop', 'versus', 'online', 'bots', 'pass']);

const tagPalette = ['red', 'orange', 'yellow', 'green', 'aqua', 'blue', 'purple'].map((name) => `var(--${name}-b)`);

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

/**
 * What the maker's new game is doing, right after New Game lands here (#3256): its setup, then the running job in the
 * job's own words. The bar shows only a percent the server gave.
 */
function GameProgress({ game, owned }: { game: GameSummary; owned: boolean }) {
  const { resuming, resume } = useResumeCreation(game.id);
  // The games list already polls the maker's active jobs; this reads the same cache.
  const job: JobView | undefined = indexActiveJobs(useActiveJobs().data ?? []).get(game.id);
  if (game.creationStatus === 'failed' && !resuming)
    return owned ? (
      <RetryLine message="Setup failed." onRetry={resume} />
    ) : (
      <p className="games-detail-status" role="status">
        Setup failed
      </p>
    );
  if (game.creationStatus === 'creating' || resuming)
    return (
      <p className="games-detail-status" role="status">
        Creating…
      </p>
    );
  if (!job) {
    // The approved card keeps Play and Edit as they are; a maker's brand-new game says it is there (#3256).
    const fresh = owned && !game.lastPlayedAt && Date.now() - Date.parse(game.createdAt) < 24 * 60 * 60 * 1000;
    return fresh ? (
      <p className="games-detail-status" role="status">
        Ready
      </p>
    ) : null;
  }
  const percent = job.progressPercent;
  // The server's own words when it gives them; otherwise the build chat's, never a raw state such as "admitted".
  const words =
    job.friendlyState ??
    job.stageText ??
    (['queued', 'admitted'].includes(job.state) ? 'Waiting to start' : 'Building…');
  return (
    <div className="games-detail-status" role="status">
      <span>{percent == null ? words : `${words} ${percent}%`}</span>
      {percent != null && <GlassProgress value={percent} label={words} />}
    </div>
  );
}

export function GameDetail({
  game,
  onPlay,
  onEdit,
  editLoading = false,
  canManage = false,
  initialCogOpen = false,
  canViewForks = false,
  allowDownload = false,
  moderation,
  publishedVersion,
  onClose,
  sharedCover,
  onInitialContentSettled,
  initialContentKey,
}: {
  game: GameSummary;
  sharedCover?: boolean;
  onPlay?(): void;
  onEdit?(): void;
  /** The editor is loading behind this list: every action waits so none can abandon the hold. */
  editLoading?: boolean;
  /** Whether the viewer may open the cog (Activity, Versions, and Access for the owner). */
  canManage?: boolean;
  initialCogOpen?: boolean;
  /** Whether the current account may inspect forks. */
  canViewForks?: boolean;
  /** Whether the current account may open the handheld download picker. */
  allowDownload?: boolean;
  moderation?: ModerationScope;
  publishedVersion?: string | null;
  onInitialContentSettled?(): void;
  initialContentKey?: string;
  onClose(): void;
}) {
  const close = useRef<HTMLButtonElement>(null);
  const { description, tags, stats } = detailOf(game);
  const meta = stats.version && `v${stats.version}`;
  const edit = Boolean(onEdit && game.canEdit !== false);
  const manageGame = Boolean((game.canManageAccess || game.canManageRelease) && canManage);
  const moderateGame = !game.id.startsWith('showcase:') ? moderation : undefined;
  const showForks = canViewForks && !game.id.startsWith('showcase:') && game.canPlay !== false;
  const canDownload = Boolean(allowDownload && onPlay && game.canPlay !== false);
  const settings = manageGame || Boolean(moderateGame) || showForks || canDownload;
  const cog = useRef<HTMLButtonElement>(null);
  const [cogOpen, setCogOpen] = useState(initialCogOpen);
  const [downloadOpen, setDownloadOpen] = useState(false);
  const downloadTrigger = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    if (!downloadOpen && downloadTrigger.current?.isConnected) {
      downloadTrigger.current.focus();
      downloadTrigger.current = null;
    }
  }, [downloadOpen]);
  const cogContext = useRef({ gameId: game.id, ownerId: game.ownerId, canManage, canViewForks, allowDownload });
  useLayoutEffect(() => {
    const previous = cogContext.current;
    if (
      previous.gameId !== game.id ||
      previous.ownerId !== game.ownerId ||
      previous.canManage !== canManage ||
      previous.canViewForks !== canViewForks ||
      previous.allowDownload !== allowDownload
    )
      setCogOpen(false);
    cogContext.current = { gameId: game.id, ownerId: game.ownerId, canManage, canViewForks, allowDownload };
  }, [game.id, game.ownerId, canManage, canViewForks, allowDownload]);
  useLayoutEffect(() => {
    if (!canDownload) setDownloadOpen(false);
  }, [canDownload]);
  useLayoutEffect(() => close.current?.focus({ preventScroll: true }), [game.id]);
  return (
    <section
      className="games-spotlight"
      data-controller-focus-scope
      aria-live="polite"
      aria-label={`${game.title} spotlight`}
      onKeyDown={(event) => {
        // A dialog portalled out of a cog tool (rollback, ticket) closes itself; the spotlight stays.
        if (event.key === 'Escape' && !event.defaultPrevented && event.currentTarget.contains(event.target as Node)) {
          event.preventDefault();
          onClose();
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
          {game.delistedAt ? (
            <span className="game-new-badge">Delisted</span>
          ) : (
            game.releaseState === 'coming_soon' && <span className="game-new-badge">Coming soon</span>
          )}
        </span>
      </div>
      <GlassOrb ref={close} className="games-close" aria-label="Close game" onClick={onClose}>
        <Icon name="canvasClose" size={18} />
      </GlassOrb>
      <div className="games-spotlight-copy">
        <div className="games-title-row">
          {(game.trailerUrl || game.logoInArt) && game.logoMeta && game.logoUrl ? (
            <h1 aria-label={game.title}>
              <img className="games-detail-logo" {...apiMediaProps(game.logoUrl)} alt="" />
            </h1>
          ) : (
            <h1>{game.title}</h1>
          )}
          {/* Kevin 2026-12-23: no creator line; the version is a small tag right of the title. */}
          {(meta || stats.plays) && (
            <span className="games-title-tags">
              {meta && <GlassTag className="games-version-pill">{meta}</GlassTag>}
              {stats.plays && (
                <GlassTag className="games-plays-pill">
                  <PlaysIcon />
                  {`${stats.plays} plays`}
                </GlassTag>
              )}
            </span>
          )}
        </div>
        {description && <p className="games-tagline">{description}</p>}
        {tags.length > 0 && (
          <ul className="games-detail-tags" aria-label="Tags">
            {tags.map((tag, index) => (
              <li key={`${tag.key}:${index}`} style={{ '--tag-color': tag.color } as CSSProperties}>
                <DetailTagIcon tag={tag.key} />
                <span>{tag.label}</span>
              </li>
            ))}
          </ul>
        )}
        <GameProgress game={game} owned={Boolean(game.canEdit)} />
        <div className="games-spotlight-actions">
          {game.canFork ? (
            <ForkGameButton key={game.id} gameId={game.id} disabled={editLoading} />
          ) : (
            <GlassPlayButton
              wide
              fill
              className="games-play"
              onClick={onPlay ? () => (closeFullscreenTrailer(), onPlay()) : undefined}
              disabled={editLoading || !onPlay || game.canPlay === false}
            />
          )}
          {edit && (
            <GlassEditButton
              wide
              className="games-edit"
              onClick={onEdit}
              disabled={editLoading}
              aria-busy={editLoading}
            />
          )}
          {!game.delistedAt && !game.id.startsWith('showcase:') && (
            <RequestButton
              game={game}
              disabled={editLoading}
              onInitialSettled={onInitialContentSettled}
              initialSelectionKey={initialContentKey}
            />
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
              canManageAccess: manageGame && game.canManageAccess,
              canEdit: edit,
            }}
            managementTools={manageGame}
            showForks={showForks}
            onDownload={
              canDownload
                ? () => {
                    downloadTrigger.current = document.activeElement as HTMLElement;
                    setDownloadOpen(true);
                  }
                : undefined
            }
            settings={
              moderateGame ? (
                <GameModerationActions
                  key={JSON.stringify(moderateGame)}
                  game={game}
                  scope={moderateGame}
                  publishedVersion={publishedVersion}
                />
              ) : undefined
            }
            onEscape={() => {
              setCogOpen(false);
              cog.current?.focus();
            }}
          />
        ) : null}
        {downloadOpen &&
          createPortal(
            <div
              className="ogm-glass-scrim ogm-scrim-behind ogm-scrim-screen deck-export-scrim"
              data-gm-overlay-allowed
            >
              <DeckExportSheet onBack={() => setDownloadOpen(false)} onClose={() => setDownloadOpen(false)} />
            </div>,
            document.body,
          )}
      </div>
    </section>
  );
}
