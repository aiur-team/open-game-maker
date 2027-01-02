import { ICONS } from '../../icons';
import type { Showcase } from './showcase';
import type { Branch, MemberJob, JobKind, JobState, SlotId, ViewportId } from '@ogm/contracts';

export type { Branch };

// OGM-012's list response currently has no shared client type. Optional fields are the forward-compatible display
// projection named by OGM-073; the adapter keeps today's smaller response useful while those fields land.
export type DisplayImage = {
  width: number;
  height: number;
  sources: Record<'avif' | 'webp' | 'png', { width: number; path: string }[]>;
};

export type GameSummary = {
  showcase?: Showcase;
  id: string;
  creationStatus?: 'creating' | 'failed' | 'ready';
  ownerId: string;
  title: string;
  creatorName?: string;
  demo?: boolean;
  /** Brought in from an external repository; the library card shows an Imported tag. */
  imported?: boolean;
  /** The shareable `/play/<slug>` segment; null only for a game written before slugs existed. */
  slug?: string | null;
  visibility?: 'listed' | 'private';
  releaseState?: 'released' | 'coming_soon';
  delistedAt?: string | null;
  canPlay?: boolean;
  /** The viewer may fork this game but not play it: Fork takes Play's place. */
  canFork?: boolean;
  canEdit?: boolean;
  canManageAccess?: boolean;
  canManageRelease?: boolean;
  repoVisibility?: 'public' | 'private';
  repo: { owner: string; name: string; url?: string; visibility?: 'public' | 'private' } | null;
  createdAt: string;
  updatedAt?: string;
  lastPlayedAt?: string | null;
  logoInArt?: boolean;
  logoUrl?: string | null;
  logoStatus?: 'pending' | 'failed';
  logoMeta?: { aiGenerated: boolean; source: string };
  /** For the owner, while the New Game logo says an earlier name of the game: that logo, and the look it was made in. */
  renamedLogo?: {
    requestId: string;
    index: number;
    /** The background under it, which another logo keeps. */
    background?: string;
    url: string;
    title: string;
    look: { lookId?: string; vibe?: string };
  };
  logoImage?: DisplayImage | null;
  coverImage?: DisplayImage | null;
  slotImages?: Partial<Record<SlotId, Partial<Record<ViewportId, DisplayImage>>>>;
  loadingUrls?: { portrait?: string; landscape: string };
  loadingImages?: { portrait?: DisplayImage; landscape: DisplayImage };
  /** The game's own loading track; without one the app plays its title music while the game loads. */
  loadingMusicUrl?: string;
  coverUrl?: string | null;
  trailerUrl?: string | null;
  publishedReleaseId?: string | null;
  tagline?: string;
  tags?: string[];
  /** Play-data stats; a stat the game has no data for is absent. */
  stats?: { rating?: number; plays?: number; version?: string };
  choices?: { genre?: string[]; vibe?: string[] };
};

export type JobView = Pick<MemberJob, 'id' | 'gameId'> & {
  kind: JobKind;
  state: JobState;
  friendlyState?: string;
  stageText?: string;
  progressPercent?: number | null;
  updatedAt?: string;
};

export const TERMINAL_JOB_STATES = new Set<JobState>(['done', 'failed', 'cancelled']);

export function isGameSetupIncomplete(game: GameSummary): boolean {
  return game.creationStatus === 'creating' || game.creationStatus === 'failed';
}

// Blobs predates manifest genres; its established puzzle genre remains available until it is republished.
export function gameGenres(game: GameSummary): string[] {
  return game.choices?.genre ?? (game.slug === 'blobs' ? ['puzzle'] : []);
}

export function gameTags(game: GameSummary): string[] {
  return [...new Set([...(game.tags ?? []), ...gameGenres(game), ...(game.choices?.vibe ?? [])])];
}

export function gameUpdatedAt(game: GameSummary): string {
  return game.updatedAt ?? game.createdAt;
}

// Manifest tags are free text; these spellings name an icon the set already has.
const TAG_ICONS: Record<string, string> = {
  'pixel art': 'pixel',
  'turn based': 'turns',
  narrative: 'story',
  'single player': 'solo',
  singleplayer: 'solo',
  multiplayer: 'party',
  'toy 3d': 'toy3d',
};

const PENCIL_TAGS = new Set(['pencil', 'sketch']);

export function tagArtwork(key: string): string {
  return PENCIL_TAGS.has(key) ? 'edit' : key;
}

/** Genre labels can come from creators; unknown labels use the existing generic icon. */
export function genreIcon(name: string): string {
  const key = name
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, ' ');
  if (Object.hasOwn(TAG_ICONS, key)) return TAG_ICONS[key]!;
  return Object.hasOwn(ICONS, tagArtwork(key)) ? key : 'other';
}
