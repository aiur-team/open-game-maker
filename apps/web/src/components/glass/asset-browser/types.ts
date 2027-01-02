import type { MouseEvent, PointerEvent, ReactNode } from 'react';
import type { AssetSound } from '../../../lib/sound/level';
import type { LicenceKind } from '../Catalogue';

export type AssetBrowserSurface = 'catalogue' | 'newgame' | 'picks' | 'drawer' | 'allowlist';
export type AssetBrowserScope = 'allowed' | 'all';
export type AssetBrowserSort = 'pack' | 'az' | 'za';
export type AssetBrowserImage = { src: string; src2x?: string; mode?: 'pixel' | 'contain' | 'cover' };

export type AssetBrowserItem = {
  id: string;
  name: string;
  pack?: string;
  /** The pack's name on a phone, where the parent style is already in the breadcrumb. */
  packShort?: string;
  packId?: string;
  image?: string;
  imageMode?: AssetBrowserImage['mode'];
  kind?: string;
  license?: LicenceKind;
  ours?: boolean;
  canAllow?: boolean;
  /** A picture that its own page would only show again. */
  plain?: boolean;
  /** Set for a whole category or album, which is rated and selected as one thing. */
  categoryPath?: readonly string[];
  /** How many assets a whole category holds. */
  count?: number;
  note?: string;
  review?: AssetBrowserVote | null;
  /** Where `review` is kept, so that a chat can follow it. */
  ratedIn?: string;
  state?: 'allowed' | 'unallowed' | 'disliked';
  audio?: {
    src?: string;
    waveform?: readonly number[];
    waveformUrl?: string;
    duration?: number;
    /** What was measured in the file, so that it plays as loud as in the game. */
    sound?: AssetSound;
  };
};

export type AssetBrowserCategory = {
  id: string;
  label: string;
  subtitle?: string;
  count: number;
  icon?: string;
  thumb?: AssetBrowserImage;
  thumbnail?: AssetBrowserImage;
  thumbnailRevision?: string | number;
  thumbnailPending?: boolean;
  images?: readonly AssetBrowserImage[];
  varied?: boolean;
  /** Shows the wave of the category's first sound. */
  audio?: AssetBrowserItem['audio'];
  /** Picks the generated art for audio without a cover. */
  artKey?: string;
  review?: AssetBrowserReview;
  /** Checks everything in it. Missing where only one asset fits. */
  selection?: { state: boolean | 'mixed'; selecting?: boolean; onToggle(): void };
  onClick(): void;
};

/**
 * Whether an asset's page has more than its picture (creator 2026-12-23, #4048): Allowed assets says where the game uses
 * it, and the Catalogue without a game sends it to one of the creator's games.
 */
export const hasOwnPage = (item: AssetBrowserItem, surface: AssetBrowserSurface, inGame: boolean) =>
  !item.plain || surface === 'allowlist' || (surface === 'catalogue' && !inGame);

export type AssetBrowserGroup = { id: string; label?: string; items: readonly AssetBrowserItem[] };

export type AssetBrowserAlbum = {
  id: string;
  title: string;
  artist?: string;
  count: number;
  tracks: readonly AssetBrowserItem[];
  onOpen?: () => void;
  onToggle?: () => void | Promise<boolean>;
  selecting?: boolean;
  selected?: boolean | 'mixed';
  review?: AssetBrowserReview;
};

export type AssetBrowserVote = 'want' | 'avoid';
export type AssetBrowserReview = {
  title: string;
  vote?: AssetBrowserVote;
  note?: string;
  canAllow: boolean;
  readOnly?: boolean;
  /** The reviewed assets' pictures: one shows in full, several show as previews. */
  previews?: readonly { id: string; image?: AssetBrowserImage; icon?: string; artKey?: string }[];
  /** Shows instead of the picture, such as a character that moves. */
  media?: ReactNode;
  /** Set where a note can only be kept with a thumbs-down. */
  noteOnDislike?: boolean;
  selection?: { label: string; pressed: boolean | 'mixed'; onToggle(select: boolean): void | Promise<boolean> };
  onApply(vote: AssetBrowserVote | null | undefined, note?: string): void | boolean | Promise<boolean>;
  onDoneUnchanged?(): void;
  onDetails?(): void;
};
/** Ratings that still have to be sent. */
export type AssetBrowserReviewQueue = { count: number; destination: string; disabled?: boolean; onSend(): void };
export type AssetBrowserOpenReview = (review: AssetBrowserReview, anchor: HTMLElement) => void;
export type AssetBrowserReviewTotals = { up: number; down: number; notes: number };

/** Thumbs for everything selected. Choosing one only marks it; the bar's check applies it. */
export type AssetBrowserSelectionVote = {
  vote?: AssetBrowserVote;
  canAllow: boolean;
  onVote(vote: AssetBrowserVote): void;
};
/**
 * The bar's one check. It applies a thumb that was just chosen, and then does what the screen is for, such as filling a
 * slot of the game.
 */
export type AssetBrowserDone = {
  /** Names the button, such as "Add to Floors". */
  label: string;
  /** Missing while there is nothing to finish with. */
  onDone?(): void;
};
export type AssetBrowserRating = { item: AssetBrowserItem; vote?: AssetBrowserVote; note?: string };
/** The ratings behind the totals. One with neither a vote nor a note is gone. */
export type AssetBrowserRatings = {
  entries: readonly AssetBrowserRating[];
  readOnly?: boolean;
  /** Set where a note can only be kept with a thumbs-down. */
  noteOnDislike?: boolean;
  onChange(item: AssetBrowserItem, vote: AssetBrowserVote | null | undefined, note?: string): void;
  /** Takes the thumb and the note away. */
  onRemove(item: AssetBrowserItem): void;
};
/** Everything the open view lists, for the one control that selects it all. */
export type AssetBrowserView = {
  title: string;
  count: number;
  selected: boolean | 'mixed';
  selecting?: boolean;
  onToggle(): void;
};

export type AssetBrowserFacet = {
  label: string;
  icon?: 'camera' | 'view';
  /** An outer level's own facet: a phone lists it in the filter sheet, and a wide rail keeps showing it. */
  outer?: boolean;
  options: readonly { id: string; label: string; count?: number; selected: boolean; onClick(): void }[];
};

export type AssetBrowserPackOption = {
  id: string;
  label: string;
  /** The name to show in the phone sheet, where the parent style is already in the breadcrumb. */
  shortLabel?: string;
  count?: number;
  selected: boolean;
  /** Set false for an option that is not a pack, so it keeps its icon. */
  preview?: boolean;
  /** Set for an audio pack, which gets the same generated art as its album when it has no cover. */
  artKey?: string;
};
export type AssetBrowserPackFilter = {
  label: string;
  options: readonly AssetBrowserPackOption[];
  /** The most options one filter can hold. */
  max?: number;
  /** Assets left in this view by the applied filter; undefined while they load. */
  resultCount?: number;
  /** Pictures of the pack's own matches in this view. */
  loadImages?(id: string, signal: AbortSignal): Promise<readonly AssetBrowserImage[]>;
  onChange(selected: readonly string[]): void;
};

export type AssetBrowserWaveformLoader = (
  url: string,
  signal: AbortSignal,
) => Promise<{ peaks?: readonly number[]; pending?: boolean; retryAfterMs?: number }>;

export type AssetBrowserCarry = {
  press(item: AssetBrowserItem, event: PointerEvent): void;
  /** False for the click that ends a drag. */
  tapped(event: MouseEvent): boolean;
};

export type GlassAssetBrowserProps = {
  surface?: AssetBrowserSurface;
  /** What is listed still answers the words before the ones just typed. */
  searching?: boolean;
  /** Selects several assets from the start, where picking them is what the screen is for. Elsewhere a button does. */
  startInBulk?: boolean;
  game?: { name: string; image?: string; comingSoonLogo?: boolean };
  scope?: AssetBrowserScope;
  onScopeChange?: (scope: AssetBrowserScope) => void;
  search?: { value: string; onChange(value: string): void };
  breadcrumbs: readonly { id: string; label: string; onClick(): void }[];
  categories?: readonly AssetBrowserCategory[];
  groups?: readonly AssetBrowserGroup[];
  featured?: AssetBrowserGroup;
  tracks?: readonly AssetBrowserItem[];
  albums?: readonly AssetBrowserAlbum[];
  audioLayout?: boolean;
  siblings?: AssetBrowserFacet;
  /** What a tap on an asset opens, on every screen. */
  itemReview: (item: AssetBrowserItem) => AssetBrowserReview;
  view?: AssetBrowserView;
  reviewQueue?: AssetBrowserReviewQueue;
  reviewTotals?: AssetBrowserReviewTotals;
  ratings?: AssetBrowserRatings;
  onSelectionNote?: (items: readonly AssetBrowserItem[]) => AssetBrowserReview;
  packs?: AssetBrowserPackFilter;
  facet?: AssetBrowserFacet;
  sort?: { value: AssetBrowserSort; onCycle(): void; onChange?(value: AssetBrowserSort): void };
  selected: readonly AssetBrowserItem[];
  /** Listed assets that are selected with their whole category. */
  covered?: ReadonlySet<string>;
  onToggle: (item: AssetBrowserItem) => void;
  onClear: () => void;
  selectionVote?: AssetBrowserSelectionVote;
  done?: AssetBrowserDone;
  onOpenAsset?: (item: AssetBrowserItem) => void;
  loadWaveform?: AssetBrowserWaveformLoader;
  /** Carries an asset's picture out of the browser, such as into a room of the game. */
  carry?: AssetBrowserCarry;
  status?: ReactNode;
  notice?: string;
  footer?: ReactNode;
};
