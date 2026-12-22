import type { ReactNode } from 'react';
import type { LicenceKind } from '../Catalogue';

export type AssetBrowserSurface = 'catalogue' | 'newgame' | 'picks' | 'drawer' | 'allowlist';
export type AssetBrowserScope = 'allowed' | 'all';
export type AssetBrowserSort = 'pack' | 'az' | 'za';
export type AssetBrowserImage = { src: string; src2x?: string; mode?: 'pixel' | 'contain' | 'cover' };

export type AssetBrowserItem = {
  id: string;
  name: string;
  pack?: string;
  packId?: string;
  subtitle?: string;
  image?: string;
  imageMode?: AssetBrowserImage['mode'];
  kind?: string;
  license?: LicenceKind;
  ours?: boolean;
  canAllow?: boolean;
  categoryPath?: readonly string[];
  note?: string;
  review?: AssetBrowserVote | null;
  state?: 'allowed' | 'unallowed' | 'disliked';
  dislike?: { at: string; note?: string; source?: string };
  audio?: { src?: string; waveform?: readonly number[]; waveformUrl?: string; duration?: number };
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
  onClick(): void;
};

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
  selection?: { label: string; pressed: boolean | 'mixed'; onToggle(select: boolean): void | Promise<boolean> };
  onApply(vote: AssetBrowserVote | null | undefined, note?: string): void | boolean | Promise<boolean>;
  onDoneUnchanged?(): void;
  onDetails?(): void;
};
export type AssetBrowserReviewQueue = {
  up: number;
  down: number;
  notes: number;
  count: number;
  destination?: string;
  disabled?: boolean;
  onSend(): void;
};
export type AssetBrowserOpenReview = (review: AssetBrowserReview, anchor: HTMLElement) => void;
export type AssetBrowserReviewTotals = Pick<AssetBrowserReviewQueue, 'up' | 'down'> &
  Partial<Pick<AssetBrowserReviewQueue, 'notes'>>;

/** Thumbs for everything selected. Choosing one only marks it; Done applies it and ends the selection. */
export type AssetBrowserSelectionVote = {
  vote?: AssetBrowserVote;
  canAllow: boolean;
  onVote(vote: AssetBrowserVote): void;
  /** Missing until there is a vote to finish with. */
  onDone?(): void;
};
export type AssetBrowserRating = { item: AssetBrowserItem; vote?: AssetBrowserVote; note?: string };
/** The ratings behind the totals. One with neither a vote nor a note is gone. */
export type AssetBrowserRatings = {
  entries: readonly AssetBrowserRating[];
  readOnly?: boolean;
  onChange(item: AssetBrowserItem, vote: AssetBrowserVote | null | undefined, note?: string): void;
};
/** Everything the open view lists, for the one control that selects it all. */
export type AssetBrowserView = {
  title: string;
  count: number;
  selected: boolean | 'mixed';
  selecting?: boolean;
  onToggle(): void;
  /** Rates the whole category instead, where it holds too many assets to select one by one. */
  review?: AssetBrowserReview;
};

/** Puts the selection in a place of the game, such as a pool of music: the browser's last step there. */
export type AssetBrowserPick = {
  /** Names the button, such as "Add to Floors". */
  label: string;
  disabled?: boolean;
  onPick(items: readonly AssetBrowserItem[]): void;
};

export type AssetBrowserFacet = {
  label: string;
  icon?: 'camera' | 'view';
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

export type GlassAssetBrowserProps = {
  surface?: AssetBrowserSurface;
  game?: { name: string; image?: string; comingSoonLogo?: boolean };
  scope?: AssetBrowserScope;
  onScopeChange?: (scope: AssetBrowserScope) => void;
  breadcrumbs: readonly { id: string; label: string; onClick(): void }[];
  categories?: readonly AssetBrowserCategory[];
  groups?: readonly AssetBrowserGroup[];
  featured?: AssetBrowserGroup;
  tracks?: readonly AssetBrowserItem[];
  albums?: readonly AssetBrowserAlbum[];
  audioLayout?: boolean;
  siblings?: AssetBrowserFacet;
  itemReview?: (item: AssetBrowserItem) => AssetBrowserReview;
  view?: AssetBrowserView;
  reviewQueue?: AssetBrowserReviewQueue;
  reviewTotals?: AssetBrowserReviewTotals;
  ratings?: AssetBrowserRatings;
  /** Show draft vote totals with direct thumbs in the selection bar. */
  draftReviews?: boolean;
  onSelectionNote?: (items: readonly AssetBrowserItem[]) => AssetBrowserReview;
  packs?: AssetBrowserPackFilter;
  facet?: AssetBrowserFacet;
  sort?: { value: AssetBrowserSort; onCycle(): void; onChange?(value: AssetBrowserSort): void };
  selected: readonly AssetBrowserItem[];
  onToggle: (item: AssetBrowserItem) => void;
  onClear: () => void;
  selectionVote?: AssetBrowserSelectionVote;
  onRestore?: (items: readonly AssetBrowserItem[]) => void;
  onAttach?: (items: readonly AssetBrowserItem[]) => void;
  pick?: AssetBrowserPick;
  onOpenAsset?: (item: AssetBrowserItem) => void;
  loadWaveform?: AssetBrowserWaveformLoader;
  status?: ReactNode;
  notice?: string;
  footer?: ReactNode;
};
