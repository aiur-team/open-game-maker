import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { SLOT_ASSET_LIMIT } from '@ogm/contracts/browser';
import { editorAssetCompatible } from '../../features/editor/editor-asset-compatibility';
import { ApiError, api } from '../../lib/api/client';
import { useSession } from '../../lib/api/session';
import { cataloguePacks, catalogueWaveform, type Asset } from '../../routes/catalogue/api';
import { useCatalog } from '../../routes/new/catalog';
import { GlassAssetBrowser, GlassButton } from '../glass';
import { itemArtKey, itemImage } from '../glass/asset-browser/AssetBrowserCards';
import { categoryTitle } from '../glass/asset-browser/category-title';
import type {
  AssetBrowserAlbum,
  AssetBrowserCategory,
  AssetBrowserFacet,
  AssetBrowserGroup,
  AssetBrowserItem,
  AssetBrowserRating,
  AssetBrowserReview,
  AssetBrowserReviewQueue,
  AssetBrowserScope,
  AssetBrowserSort,
  AssetBrowserSurface,
  AssetBrowserVote,
} from '../glass/asset-browser/types';
import { asBrowserItem, browserAllowed, browserPage, isAllowed, type AllowlistResult, type BrowseParams } from './data';
import { countVotes, shared, useLocalReviews } from './local-reviews';
import { artistName, browserCategory, categoryItem, startingAssets } from './browser-categories';
import { useAssetSelection, type AssetGroup } from './use-asset-selection';
import { useBrowserThumbnails } from './use-browser-thumbnails';
import { usePackFilter } from './use-pack-filter';

export type SoundReview = Pick<AssetBrowserItem, 'id' | 'name' | 'image' | 'packId' | 'categoryPath'> & {
  item: AssetBrowserItem;
  kind?: AssetBrowserVote;
  note?: string;
  at: string;
  pending: boolean;
};
export type SoundRatings = Readonly<Record<string, SoundReview>>;

type Props = {
  surface?: AssetBrowserSurface;
  game?: { id: string; name: string; image?: string; comingSoonLogo?: boolean };
  query?: string;
  use?: 'all' | 'in-game';
  kinds?: readonly string[];
  initialPath?: readonly string[];
  /** Restrict navigation to a subtree, such as the look chosen during New Game. */
  rootPath?: readonly string[];
  /** Show the catalogue's representative picks at the initial branch. */
  starterPicks?: boolean;
  initialPacks?: readonly string[];
  assetTypes?: readonly string[];
  initialTag?: string;
  initialScope?: AssetBrowserScope;
  initialSelection?: readonly AssetBrowserItem[];
  editorKind?: BrowseParams['editorKind'];
  editorRig?: string;
  editorStyle?: string;
  onApproved?: () => void;
  onPathChange?: (path: readonly string[]) => void;
  onSelectionChange?: (items: readonly AssetBrowserItem[]) => void;
  onAttach?: (items: readonly AssetBrowserItem[]) => void;
  /** Fills a slot of the game, or a `single` one, with assets it approved. A returned text says why nothing changed. */
  pick?: { label: string; single?: boolean; onPick(items: readonly AssetBrowserItem[]): string | void };
  onOpenAsset?: (asset: Asset, camera?: Camera) => void;
  readOnly?: boolean;
  footer?: ReactNode;
  audioLayout?: boolean;
  soundRatings?: SoundRatings;
  onSoundRate?: (items: readonly AssetBrowserItem[], kind?: AssetBrowserVote | null, note?: string) => void | boolean;
  soundReviewsLocked?: boolean;
  reviewQueue?: AssetBrowserReviewQueue;
  /** Keeps unsent thumbs and notes across mounts, such as a drawer closing and reopening. */
  reviewDraftKey?: string;
};

const names: Record<string, string> = {
  visual: 'Visual',
  audio: 'Audio',
  animation: 'Animation',
  pixel: 'Pixel art',
  lowpoly: 'Low poly',
  flat2d: '2D',
  hd: 'HD',
  sfx: 'SFX',
  ui: 'UI',
  smallscaleint: 'SSI (SmallScaleInt)',
};
const reviewPreviews = (items: readonly AssetBrowserItem[]) =>
  items.some((item) => item.image)
    ? items.map((item) => ({ id: item.id, image: itemImage(item), icon: item.kind, artKey: itemArtKey(item) }))
    : undefined;
const sources = {
  catalogue: 'Catalogue',
  newgame: 'New Game',
  picks: 'Editor picks',
  drawer: 'Chat',
  allowlist: 'Game assets',
};
const views = [
  ['iso', 'Isometric'],
  ['topdown', 'Top-down'],
  ['side', 'Side'],
] as const;
type View = (typeof views)[number][0];
const cameras = [
  ['iso', 'Isometric'],
  ['topdown', 'Top-down'],
  ['follow', 'Follow'],
] as const;
type Camera = (typeof cameras)[number][0];
const sorts = { pack: 'az', az: 'za', za: 'pack' } as const;
const titleOf = (id: string) => names[id] ?? id.replace(/-/g, ' ').replace(/^./, (initial) => initial.toUpperCase());
const emptyPath: readonly string[] = [];
const emptySelection: readonly AssetBrowserItem[] = [];
/** One request to a game takes this many assets, whether it saves reviews or fills a slot. */
const reviewLimit = SLOT_ASSET_LIMIT;
/** New Game keeps its ratings itself and saves them in batches. */
const draftLimit = 500;
const wholeView = '*';

export function AssetBrowser({
  surface = 'catalogue',
  game,
  query = '',
  use = 'all',
  kinds,
  initialPath = emptyPath,
  rootPath = emptyPath,
  starterPicks,
  initialPacks = emptyPath,
  assetTypes = emptyPath,
  initialTag,
  initialScope = 'allowed',
  initialSelection = emptySelection,
  editorKind,
  editorRig,
  editorStyle,
  onApproved,
  onPathChange,
  onSelectionChange,
  onAttach,
  pick,
  onOpenAsset,
  readOnly,
  footer,
  audioLayout,
  soundRatings,
  onSoundRate,
  soundReviewsLocked,
  reviewQueue,
  reviewDraftKey,
}: Props) {
  const session = useSession();
  const user = session.data?.user.id;
  const [localPath, setPath] = useState(initialPath);
  const requestedPath = onPathChange ? initialPath : localPath;
  const path = rootPath.every((id, index) => requestedPath[index] === id) ? requestedPath : rootPath;
  const [scope, setScope] = useState(initialScope);
  const [sort, setSort] = useState<AssetBrowserSort>('pack');
  const [view, setView] = useState<View>();
  const [camera, setCamera] = useState<Camera>();
  const [tag, setTag] = useState(initialTag);
  const [packs, setPacks] = useState(initialPacks);
  const pathKey = JSON.stringify(path);
  const packsKey = JSON.stringify(initialPacks);
  const look = path[1];
  const [previousFilters, setPreviousFilters] = useState({ pathKey, packsKey, look, tag: initialTag });
  const pathChanged = previousFilters.pathKey !== pathKey;
  if (onPathChange && (pathChanged || previousFilters.packsKey !== packsKey || previousFilters.tag !== initialTag)) {
    // Audio links seed their own pack filters. Other public categories keep local picks while browsing.
    const keepPacks =
      surface === 'catalogue' && !game && path.length > 0 && path[0] !== 'audio' && pathChanged && !initialPacks.length;
    if (!keepPacks) setPacks(initialPacks);
    setPreviousFilters({ pathKey, packsKey, look, tag: initialTag });
    setTag(initialTag);
    if (previousFilters.look !== look) {
      setView(undefined);
      setCamera(undefined);
    }
  }
  // The editor's picks sheet unmounts on close; its unsent reviews wait for it under the game. A slot can't send them.
  const local = useLocalReviews(
    reviewDraftKey ?? (surface === 'picks' && game && !pick ? `picks:${game.id}` : undefined),
    reviewLimit,
  );
  const { reviews, sending: sendingReviews } = local;
  const [notice, setNotice] = useState('');
  const client = useQueryClient();
  const allowlistPath = game && `/games/${encodeURIComponent(game.id)}/assets/allowlist`;
  const allowlist = useQuery({
    queryKey: ['allowlist', game?.id, user],
    queryFn: ({ signal }) => api<AllowlistResult>(allowlistPath!, { signal }),
    enabled: !!allowlistPath,
    staleTime: 30_000,
    retry: false,
  });
  const approved = allowlist.data && browserAllowed(allowlist.data);
  const localReviewEnabled = !!onAttach && !onSoundRate && !readOnly;
  const withAudioLayout = audioLayout ?? path[0] === 'audio';
  /* What the game approved for a slot is one list: a tile per genre would split its albums. */
  const listed = !!editorKind && (scope === 'allowed' || path.length === 0);
  const showAlbums = withAudioLayout && path[0] === 'audio';
  const browseInput: BrowseParams = {
    path,
    q: query.trim().slice(0, 200) || undefined,
    packs: packs.length ? packs : undefined,
    kinds,
    types: assetTypes.length ? assetTypes : undefined,
    tag,
    use: use === 'in-game' ? use : undefined,
    sort: sort === 'pack' ? undefined : sort,
    view: path[1] === 'pixel' ? view : undefined,
    allowed: scope === 'allowed' ? approved : undefined,
    editorKind,
    editorRig,
    editorStyle,
    results:
      listed || query.trim() || assetTypes.length || tag || (showAlbums && (path.length >= 3 || packs.length > 0))
        ? true
        : undefined,
  };
  const queryKey = ['asset-browser', user, game?.id, browseInput];
  const enabled = !game || !!approved || scope === 'all';
  const result = useInfiniteQuery({
    queryKey,
    queryFn: ({ pageParam, signal }) => browserPage(browseInput, pageParam, signal),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (page) => page.nextCursor ?? undefined,
    enabled,
    staleTime: 30_000,
    retry: false,
  });
  const [taxonomy, browseThumbnails] = useBrowserThumbnails({
    game,
    user,
    scope,
    path,
    surface,
    hasResults: Boolean(browseInput.results),
  });
  const packList = useQuery({
    queryKey: ['catalogue-packs', user],
    queryFn: ({ signal }) => cataloguePacks(signal),
    enabled: path.length > 0,
    staleTime: 300_000,
    retry: false,
  });
  const parentPath = path.slice(0, -1);
  const parentInput = { path: parentPath, kinds, use: browseInput.use, allowed: browseInput.allowed };
  const siblings = useQuery({
    queryKey: ['asset-browser-siblings', user, game?.id, parentInput],
    queryFn: ({ signal }) => browserPage(parentInput, undefined, signal),
    enabled: enabled && !editorKind && path.length > Math.max(1, rootPath.length),
    staleTime: 30_000,
    retry: false,
  });
  const catalogue = useCatalog();
  const recovery = useRef('');
  const queryId = JSON.stringify(queryKey);
  const dislikes = new Map(allowlist.data?.dislikes?.map((entry) => [entry.id, entry]));
  const limit = pick?.single ? 1 : onSoundRate ? draftLimit : reviewLimit;
  const selection = useAssetSelection({
    initial: initialSelection,
    limit,
    browse: browseInput,
    queryKey,
    generation: result.data?.pages[0]?.generation,
    // An album lists the same tracks whether it is opened or not.
    scope: JSON.stringify([
      user,
      game?.id,
      { ...browseInput, path: showAlbums ? path.slice(0, 3) : path, sort: undefined },
    ]),
    toItem: (asset) => asBrowserItem(asset, approved, dislikes),
    onChange: onSelectionChange,
    onNotice: setNotice,
  });
  const { selected } = selection;
  useEffect(() => {
    if (
      result.isFetchNextPageError &&
      result.error instanceof ApiError &&
      result.error.status === 409 &&
      recovery.current !== queryId
    ) {
      recovery.current = queryId;
      void client.resetQueries({ queryKey: JSON.parse(queryId) as unknown[], exact: true });
    }
  }, [result.isFetchNextPageError, result.error, client, queryId]);

  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(''), 2400);
    return () => window.clearTimeout(timer);
  }, [notice]);

  function applyReview(items: readonly AssetBrowserItem[], vote: AssetBrowserVote | null | undefined, note?: string) {
    if (onSoundRate) return onSoundRate(items, vote, note) !== false;
    if (local.apply(items, vote, note)) return true;
    setNotice(`Send your current reviews before adding more than ${reviewLimit}`);
    return false;
  }
  function applyToSelection(vote: AssetBrowserVote | null | undefined, note?: string) {
    if (!applyReview(selected, vote, note)) return false;
    // A new game wants what is checked, so a note on its own must not uncheck anything.
    if (vote !== undefined || !onSoundRate) selection.drop(selected);
    return true;
  }
  // Selected assets count as wanted, so leaving must not lose a thumbs-down that was chosen but not applied yet.
  const leaving = useRef<() => void>(undefined);
  useEffect(() => {
    const { vote } = selection;
    leaving.current = onSoundRate && vote !== undefined ? () => void applyToSelection(vote) : undefined;
  });
  useEffect(() => () => leaving.current?.(), []);
  const ratingOf = (item: AssetBrowserItem) => {
    if (onSoundRate) return { vote: soundRatings?.[item.id]?.kind, note: soundRatings?.[item.id]?.note };
    const { vote, note } = reviews[item.id] ?? {};
    // Not from the item: a selected one keeps the state it had when it was picked.
    const allowed = isAllowed(approved, item);
    const dislike = allowed ? undefined : dislikes.get(item.id);
    return { vote: vote ?? (allowed ? 'want' : dislike && 'avoid'), note: note ?? dislike?.note };
  };
  function describeReview(items: readonly AssetBrowserItem[], title: string): AssetBrowserReview {
    const ratings = items.map(ratingOf);
    return {
      title,
      vote: shared(ratings.map(({ vote }) => vote)),
      note: shared(ratings.map(({ note }) => note)),
      canAllow: items.every((item) => item.canAllow !== false),
      readOnly: soundReviewsLocked || sendingReviews,
      previews: reviewPreviews(items),
      onApply: (vote, note) => applyReview(items, vote, note),
    };
  }
  function open(next: readonly string[]) {
    if (!rootPath.every((id, index) => next[index] === id)) return;
    if (onPathChange) onPathChange(next);
    else setPath(next);
    if (surface !== 'catalogue' || game || next.length === 0) setPacks([]);
    setTag(undefined);
    if (next[1] !== path[1]) {
      setView(undefined);
      setCamera(undefined);
    }
  }
  const rating = useMutation({
    mutationFn: ({ action, items }: { action: 'allow' | 'dislike'; items: readonly AssetBrowserItem[] }) => {
      const ids = items.map(({ id }) => id);
      return api(action === 'allow' ? allowlistPath! : `${allowlistPath}/dislikes`, {
        method: 'POST',
        json: action === 'allow' ? { ids } : { ids, source: sources[surface], note: 'Thumbs down' },
      });
    },
    onMutate: () => setNotice(''),
    onSuccess: async (_, { action, items }) => {
      await Promise.all([
        client.invalidateQueries({ queryKey: ['allowlist', game?.id] }),
        client.invalidateQueries({ queryKey: ['editor-picker-allowlist', game?.id] }),
        client.invalidateQueries({ queryKey: ['asset-browser-thumbnails', user, game?.id, 'allowed'] }),
      ]);
      // What was just allowed for a slot still has to go in it.
      if (!pick || action === 'dislike') selection.drop(items);
      // A thumb that changed while this one was being saved still has to be applied.
      selection.setVote((vote) => (vote === (action === 'allow' ? 'want' : 'avoid') ? undefined : vote));
      setNotice(action === 'allow' ? 'Allowed for this game' : 'Marked as disliked');
      if (action === 'allow') onApproved?.();
    },
  });
  const first = result.data?.pages[0];
  const packMetadata = new Map(packList.data?.packs.map((pack) => [pack.id, pack]));
  const packTitle = (id: string) => packMetadata.get(id)?.title;
  const packFilter = usePackFilter({
    user,
    gameId: game?.id,
    browse: browseInput,
    first,
    enabled,
    packs,
    onPacksChange: setPacks,
    tag,
    onTagChange: setTag,
    packTitle,
  });
  const describeItemReview =
    onSoundRate || localReviewEnabled ? (item: AssetBrowserItem) => describeReview([item], item.name) : undefined;
  const categories: AssetBrowserCategory[] = (first?.categories ?? []).map((category) =>
    browserCategory(category, {
      path,
      catalogue: catalogue.data,
      taxonomy: taxonomy.data,
      revision: `${taxonomy.dataUpdatedAt}:${result.dataUpdatedAt}`,
      browseThumbnails,
      thumbnailPending: session.isPending || Boolean(user && taxonomy.isPending),
      user,
      game,
      scope,
      open,
      review: describeItemReview,
    }),
  );
  if (sort !== 'pack') categories.sort((a, b) => (sort === 'az' ? 1 : -1) * a.label.localeCompare(b.label));
  const labels = new Map(first?.trail.map(({ id, label }) => [id, label]));
  const breadcrumbs = [
    { id: 'assets', label: 'Assets', onClick: () => open(rootPath) },
    ...path
      .map((id, index) => ({
        id,
        label: labels.get(id) ?? packTitle(id) ?? titleOf(id),
        onClick: () => open(path.slice(0, index + 1)),
      }))
      .slice(Math.max(0, rootPath.length - 1)),
  ];
  const assets = new Map(
    result.data?.pages.flatMap((page) =>
      page.assets
        .filter((asset) => !editorKind || editorAssetCompatible(asset, editorKind, editorRig))
        .map((asset) => [asset.id, asset] as const),
    ),
  );
  const starters = starterPicks && path.length === rootPath.length ? startingAssets(first?.categories ?? []) : [];
  const tracks: AssetBrowserItem[] = [];
  const albumGroups = new Map<string, AssetBrowserAlbum & { tracks: AssetBrowserItem[] }>();
  const groups = new Map<string, AssetBrowserGroup & { items: AssetBrowserItem[] }>();
  for (const asset of assets.values()) {
    const item = asBrowserItem(asset, approved, dislikes);
    if (item.audio) {
      const rating = soundRatings?.[item.id];
      if (rating?.kind === 'want') item.state = 'allowed';
      if (rating?.kind === 'avoid') {
        item.state = 'disliked';
        item.dislike = { at: rating.at, source: 'New Game Sound', note: rating.note ?? 'Thumbs down' };
      }
      tracks.push(item);
      if (showAlbums) {
        const { id, title } = asset.pack;
        let album = albumGroups.get(id);
        if (!album) {
          const artist = artistName(packMetadata.get(id)?.vendor);
          album = { id, title, artist, count: first?.packs[id] ?? 0, tracks: [] };
          albumGroups.set(id, album);
        }
        album.tracks.push(item);
      }
    } else {
      const id = 'category-results';
      let group = groups.get(id);
      if (!group) groups.set(id, (group = { id, items: [] }));
      group.items.push(item);
    }
  }
  const filtered = browseInput.q || browseInput.packs || browseInput.types || browseInput.view || tag;
  /** Rates a whole category as one thing, where it holds too many assets to select one by one. */
  const largeReview = (count: number, categoryPath: readonly string[], title: string, sample?: AssetBrowserItem) =>
    count > limit && !filtered ? describeItemReview?.(categoryItem(categoryPath, title, sample)) : undefined;
  const albumChoices = [...albumGroups.values()].map((album) => {
    const count = Math.max(album.count, album.tracks.length);
    const onOpen = path.length === 3 && !query.trim() ? () => open([...path, album.id]) : undefined;
    const large = largeReview(count, [...path.slice(0, 3), album.id], album.title, album.tracks[0]);
    if (large) return { ...album, count, onOpen, review: large };
    const group: AssetGroup = { id: album.id, packId: album.id, count, items: album.tracks };
    const pressed = selection.groupState(group);
    const onToggle = (select?: boolean) => selection.toggleGroup(group, select);
    const knownIds = selection.knownIds(group);
    /* An album has a rating of its own once every track in it is known. */
    const ratings = [...(knownIds.size === count ? knownIds : [])].map((id) =>
      onSoundRate ? soundRatings?.[id] : { kind: reviews[id]?.vote ?? undefined, note: reviews[id]?.note },
    );
    return {
      ...album,
      count,
      selected: pressed,
      selecting: selection.selecting.has(album.id),
      onOpen,
      onToggle: pick?.single ? undefined : onToggle,
      review:
        onSoundRate || localReviewEnabled
          ? {
              title: album.title,
              vote: shared(ratings.map((rating) => rating?.kind)),
              note: shared(ratings.map((rating) => rating?.note)),
              canAllow: true,
              readOnly: soundReviewsLocked || sendingReviews,
              selection: { label: `Select all of ${album.title}`, pressed, onToggle },
              onApply: (vote: AssetBrowserVote | null | undefined, note?: string) =>
                selection.withGroup(group, (items) => applyReview([...items.values()], vote, note)),
            }
          : undefined,
    };
  });
  if (sort !== 'pack') albumChoices.sort((a, b) => (sort === 'az' ? 1 : -1) * a.title.localeCompare(b.title));

  const shown = [...tracks, ...[...groups.values()].flatMap(({ items }) => items)];
  const packCounts = Object.values(first?.packs ?? {});
  const everything: AssetGroup = {
    id: wholeView,
    count: Math.max(
      packCounts.reduce((sum, count) => sum + count, 0),
      shown.length,
    ),
    items: shown,
  };
  const viewTitle = categoryTitle(breadcrumbs.at(-1)!.label);
  // One open album already has its own control. A slot can hold a list of assets, or only one.
  const takesMany = pick ? !pick.single : !editorKind;
  const hasViewControl = shown.length > 0 && takesMany && !(showAlbums && packCounts.length === 1);
  const viewFacet: AssetBrowserFacet | undefined =
    path[0] === 'visual' && path[1] === 'pixel'
      ? {
          label: 'View',
          icon: 'view',
          options: views.map(([id, label]) => ({
            id,
            label,
            selected: view === id,
            onClick: () => setView((value) => (value === id ? undefined : id)),
          })),
        }
      : path[1] === 'lowpoly'
        ? {
            label: 'Camera',
            icon: 'camera',
            options: cameras.map(([id, label]) => ({
              id,
              label,
              selected: camera === id,
              onClick: () => setCamera((value) => (value === id ? undefined : id)),
            })),
          }
        : undefined;
  const canRate = !!allowlistPath && allowlist.isSuccess && !readOnly && !rating.isPending && !sendingReviews;
  const canPick = !!pick && !rating.isPending && selected.every((item) => isAllowed(approved, item));
  const canReviewSelection = !!onSoundRate || (localReviewEnabled && !!game);
  // Surfaces that attach to a chat rate a selection in its review window; the bar has thumbs everywhere else.
  const selectionReview = selected.length ? describeReview(selected, `${selected.length} selected`) : undefined;
  const selectionVote = selection.vote === undefined ? selectionReview?.vote : (selection.vote ?? undefined);
  const barVotes = onSoundRate
    ? !soundReviewsLocked
    : !canReviewSelection && !!allowlistPath && allowlist.isSuccess && !readOnly;
  const finishSelection = () => {
    selection.cancel();
    if (onSoundRate) applyToSelection(selectionVote ?? null);
    else if (selectionVote) rating.mutate({ action: selectionVote === 'want' ? 'allow' : 'dislike', items: selected });
  };
  const siblingOptions =
    path.length > rootPath.length
      ? siblings.data?.categories.map(({ id, label }) => ({
          id,
          label,
          selected: path.at(-1) === id,
          onClick: () => open([...parentPath, id]),
        }))
      : undefined;
  const openAsset = onOpenAsset
    ? (item: AssetBrowserItem) => {
        const asset = assets.get(item.id) ?? starters.find(({ id }) => id === item.id);
        if (asset) onOpenAsset(asset, path[1] === 'lowpoly' ? camera : undefined);
      }
    : undefined;
  const pendingReviews = local.pending;
  // What can still change, newest first: all of a new game's ratings, or the reviews that are not sent yet.
  const rated: AssetBrowserRating[] = onSoundRate
    ? Object.values(soundRatings ?? {})
        .sort((a, b) => b.at.localeCompare(a.at))
        .map(({ item, kind, note }) => ({ item, vote: kind, note }))
    : pendingReviews.map(({ item, vote, note }) => ({ item, vote: vote ?? undefined, note })).reverse();
  const reviewTotals = {
    ...countVotes(rated.map(({ vote }) => vote)),
    notes: (onSoundRate && rated.filter(({ note }) => note).length) || undefined,
  };
  async function sendLocalReviews(picks?: readonly AssetBrowserItem[]) {
    if (!onAttach || (game && !canRate)) return false;
    const outcome = await local.send({
      allowlistPath,
      source: sources[surface],
      picks,
      attach: onAttach,
      saved: () =>
        Promise.all([
          client.invalidateQueries({ queryKey: ['allowlist', game?.id] }),
          client.invalidateQueries({ queryKey: ['editor-picker-allowlist', game?.id] }),
          client.invalidateQueries({ queryKey: ['asset-browser-thumbnails', user, game?.id, 'allowed'] }),
        ]),
    });
    if (outcome === 'failed' && allowlistPath) void client.invalidateQueries({ queryKey: ['allowlist', game?.id] });
    if (outcome !== 'idle')
      setNotice(outcome === 'sent' ? 'Reviews attached to chat' : 'Could not save reviews. Try again.');
    return outcome === 'sent';
  }
  // Picks carry the unsent thumbs and notes into the same message; they stay unsent only when the game cannot save them.
  const attachPicks =
    onAttach &&
    (async (items: readonly AssetBrowserItem[]) => {
      if (pendingReviews.length && !(game && !canRate)) {
        if (!(await sendLocalReviews(items))) return;
      } else onAttach(items.map(local.withReview));
      selection.drop(items);
    });
  const status = (
    <>
      {((allowlist.isPending && !!game && scope === 'allowed') || (enabled && result.isPending)) && (
        <p role="status">Loading assets…</p>
      )}
      {allowlist.isError && (
        <p role="alert">
          Could not load game assets.{' '}
          <GlassButton size="sm" onClick={() => void allowlist.refetch()}>
            Retry
          </GlassButton>
        </p>
      )}
      {result.isError && !result.isFetchNextPageError && (
        <p role="alert">
          Could not load the catalogue.{' '}
          <GlassButton size="sm" onClick={() => void result.refetch()}>
            Retry
          </GlassButton>
        </p>
      )}
      {rating.isError && <p role="alert">Could not update the game assets. Try again.</p>}
      {result.isSuccess && !categories.length && !assets.size && packFilter?.resultCount !== 0 && (
        <p>No assets found.</p>
      )}
    </>
  );
  return (
    <GlassAssetBrowser
      surface={surface}
      game={game}
      scope={scope}
      onScopeChange={setScope}
      breadcrumbs={breadcrumbs}
      categories={categories}
      groups={[...groups.values()]}
      tracks={tracks}
      albums={showAlbums ? albumChoices : undefined}
      audioLayout={withAudioLayout}
      itemReview={describeItemReview}
      featured={
        starters.length
          ? {
              id: 'starting-picks',
              label: 'Starting picks',
              items: starters.map((asset) => asBrowserItem(asset, approved, dislikes)),
            }
          : undefined
      }
      draftReviews={!!onSoundRate}
      reviewQueue={
        reviewQueue
          ? {
              ...reviewQueue,
              onSend: () => {
                reviewQueue.onSend();
                setNotice('Reviews attached to Talk');
              },
            }
          : localReviewEnabled && pendingReviews.length
            ? {
                ...countVotes(pendingReviews.map(({ vote }) => vote)),
                notes: pendingReviews.filter(({ note }) => !!note).length,
                count: pendingReviews.length,
                destination: 'the agent',
                disabled: sendingReviews || (!!game && !canRate),
                onSend: () => void sendLocalReviews(),
              }
            : undefined
      }
      reviewTotals={reviewTotals}
      ratings={
        onSoundRate || localReviewEnabled
          ? {
              entries: rated,
              readOnly: soundReviewsLocked || sendingReviews,
              onChange: (item, vote, note) => void applyReview([item], vote, note),
            }
          : undefined
      }
      view={
        hasViewControl
          ? {
              title: viewTitle,
              count: everything.count,
              selected: selection.groupState(everything),
              selecting: selection.selecting.has(wholeView),
              onToggle: () => void selection.toggleGroup(everything),
              review:
                path.length > rootPath.length ? largeReview(everything.count, path, viewTitle, shown[0]) : undefined,
            }
          : undefined
      }
      onSelectionNote={
        canReviewSelection
          ? (items) => ({
              ...describeReview(items, `${items.length} selected`),
              vote: selectionVote,
              onApply: (vote, note) => applyToSelection(vote === undefined ? selection.vote : vote, note),
              onDoneUnchanged:
                selection.vote !== undefined
                  ? () => void applyToSelection(selection.vote)
                  : attachPicks && (() => void attachPicks(items)),
            })
          : undefined
      }
      siblings={
        siblingOptions?.length
          ? { label: labels.get(parentPath.at(-1) ?? '') ?? 'Categories', options: siblingOptions }
          : undefined
      }
      packs={packFilter}
      facet={viewFacet}
      sort={path.length ? { value: sort, onCycle: () => setSort(sorts[sort]), onChange: setSort } : undefined}
      selected={selected}
      onToggle={selection.toggle}
      onClear={selection.clear}
      selectionVote={
        barVotes && selectionReview
          ? {
              vote: selectionVote,
              canAllow: selectionReview.canAllow,
              // Tapping the chosen thumb again takes it back. Only a draft can also lose the rating it already had.
              onVote: (next) =>
                selection.setVote(
                  next !== selectionVote ? next : onSoundRate && selectionReview.vote ? null : undefined,
                ),
              onDone:
                (onSoundRate || canRate) &&
                (selectionVote ? selectionVote === 'avoid' || selectionReview.canAllow : selection.vote === null)
                  ? finishSelection
                  : undefined,
            }
          : undefined
      }
      onRestore={canRate ? (items) => rating.mutate({ action: 'allow', items }) : undefined}
      onAttach={attachPicks && ((items) => void attachPicks(items))}
      pick={
        // A new thumb comes first: the bar has one check, and it applies that.
        pick && selectionVote === selectionReview?.vote
          ? { ...pick, disabled: !canPick, onPick: (items) => setNotice(pick.onPick(items) ?? '') }
          : undefined
      }
      onOpenAsset={openAsset}
      loadWaveform={catalogueWaveform}
      status={status}
      notice={notice}
      footer={
        <>
          {(result.hasNextPage || result.isFetchNextPageError) && (
            <GlassButton
              size="sm"
              disabled={result.isFetchingNextPage}
              onClick={() => {
                if (result.error instanceof ApiError && result.error.status === 409)
                  void client.resetQueries({ queryKey, exact: true });
                else void result.fetchNextPage({ cancelRefetch: false });
              }}
            >
              {result.isFetchNextPageError ? 'Retry' : result.isFetchingNextPage ? 'Loading…' : 'Load more'}
            </GlassButton>
          )}
          {footer}
        </>
      }
    />
  );
}
