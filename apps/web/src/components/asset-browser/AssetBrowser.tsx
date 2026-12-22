import { useInfiniteQuery, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { SLOT_ASSET_LIMIT } from '@ogm/contracts/browser';
import { editorAssetCompatible } from '../../features/editor/editor-asset-compatibility';
import { ApiError } from '../../lib/api/client';
import { useSession } from '../../lib/api/session';
import { cataloguePacks, catalogueWaveform, type Asset } from '../../routes/catalogue/api';
import { useCatalog } from '../../routes/new/catalog';
import { GlassAssetBrowser, GlassButton } from '../glass';
import { categoryTitle } from '../glass/asset-browser/category-title';
import type {
  AssetBrowserAlbum,
  AssetBrowserCategory,
  AssetBrowserDone,
  AssetBrowserFacet,
  AssetBrowserGroup,
  AssetBrowserItem,
  AssetBrowserReview,
  AssetBrowserScope,
  AssetBrowserSort,
  AssetBrowserSurface,
  AssetBrowserVote,
} from '../glass/asset-browser/types';
import { asBrowserItem, browserAllowed, browserPage, isAllowed, type BrowseParams } from './data';
import { shared } from './local-reviews';
import { artistName, browserCategory, categoryItem, startingAssets } from './browser-categories';
import { useAllowlist } from './use-allowlist';
import { useAssetRatings, type RatingsDraft } from './use-asset-ratings';
import { useAssetSelection, type AssetGroup } from './use-asset-selection';
import { useBrowserThumbnails } from './use-browser-thumbnails';
import { browserRoot, useEffectsBranch } from './use-effects-branch';
import { usePackFilter } from './use-pack-filter';
import { useSearchText } from './use-search-text';

type Props = {
  surface?: AssetBrowserSurface;
  game?: { id: string; name: string; image?: string; comingSoonLogo?: boolean };
  /** What to search for, where the screen has the search field. Without it, the browser shows the field itself. */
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
  onPathChange?: (path: readonly string[]) => void;
  onSelectionChange?: (items: readonly AssetBrowserItem[]) => void;
  onAttach?: (items: readonly AssetBrowserItem[]) => void;
  /** Fills a slot of the game, or a `single` one, with assets it approved. */
  pick?: {
    label: string;
    single?: boolean;
    /** A returned text says why nothing changed. Missing while the slot still has to learn more about its pick. */
    onPick?(items: readonly AssetBrowserItem[]): string | void;
  };
  /** What the review window shows of an asset instead of its picture. `select` checks the asset. */
  preview?: (item: AssetBrowserItem, select: () => void) => ReactNode;
  onOpenAsset?: (asset: Asset, camera?: Camera) => void;
  readOnly?: boolean;
  footer?: ReactNode;
  audioLayout?: boolean;
  draft?: RatingsDraft;
  /** Keeps unsent thumbs and notes across mounts, such as a drawer closing and reopening. */
  reviewDraftKey?: string;
};

const names: Record<string, string> = {
  visual: 'Visual',
  audio: 'Audio',
  animation: 'Animation',
  vfx: 'VFX',
  pixel: 'Pixel art',
  lowpoly: 'Low poly',
  flat2d: '2D',
  hd: 'HD',
  sfx: 'SFX',
  ui: 'UI',
  smallscaleint: 'SSI (SmallScaleInt)',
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
/** What a list is about, in any order and whatever the game approved since. */
const listOf = ([, user, game, browse]: readonly unknown[]) =>
  JSON.stringify([
    user,
    game,
    { ...(browse as BrowseParams), sort: undefined, allowed: !!(browse as BrowseParams).allowed },
  ]);

export function AssetBrowser({
  surface = 'catalogue',
  game,
  query: screenQuery,
  use = 'all',
  kinds,
  initialPath = emptyPath,
  rootPath: homePath = emptyPath,
  starterPicks,
  initialPacks = emptyPath,
  assetTypes = emptyPath,
  initialTag,
  initialScope = 'allowed',
  initialSelection = emptySelection,
  editorKind,
  editorRig,
  onPathChange,
  onSelectionChange,
  onAttach,
  pick,
  preview,
  onOpenAsset,
  readOnly,
  footer,
  audioLayout,
  draft,
  reviewDraftKey,
}: Props) {
  const session = useSession();
  const user = session.data?.user.id;
  const search = useSearchText();
  const query = screenQuery ?? search.query;
  const [localPath, setPath] = useState(initialPath);
  const requestedPath = onPathChange ? initialPath : localPath;
  const rootPath = browserRoot(homePath, requestedPath);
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
  const [notice, setNotice] = useState('');
  const client = useQueryClient();
  const allowlist = useAllowlist(game?.id);
  const approved = allowlist.data && browserAllowed(allowlist.data);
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
    // A rating or another order leaves the list where it is until the new one has loaded.
    placeholderData: (shown, last) => (last && listOf(last.queryKey) === listOf(queryKey) ? shown : undefined),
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
    enabled: path.length > 0 || listed,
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
  const ratings = useAssetRatings({
    surface,
    gameId: game?.id,
    user,
    readOnly,
    draft,
    // What waits for the chat stays apart from what goes straight to the game.
    draftKey: reviewDraftKey ?? `${onAttach ? 'chat' : 'game'}:${game?.id}`,
    limit: reviewLimit,
    onAttach,
    approved,
    dislikes,
    onNotice: setNotice,
  });
  const limit = pick?.single ? 1 : draft ? draftLimit : reviewLimit;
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

  function applyToSelection(vote: AssetBrowserVote | null | undefined, note?: string) {
    if (!ratings.apply(selected, vote, note)) return false;
    // What was just allowed for a slot still has to go in it. A new game wants what is checked, so a note unchecks nothing.
    const stays = pick ? vote !== 'avoid' && vote !== null : !!draft && vote === undefined;
    if (!stays) selection.drop(selected);
    selection.setVote(undefined);
    return true;
  }
  // Selected assets count as wanted, so leaving must not lose a thumbs-down that was chosen but not applied yet.
  const leaving = useRef<() => void>(undefined);
  useEffect(() => {
    const { vote } = selection;
    leaving.current = draft && vote !== undefined ? () => void applyToSelection(vote) : undefined;
  });
  useEffect(() => () => leaving.current?.(), []);
  function open(next: readonly string[]) {
    if (!browserRoot(homePath, next).every((id, index) => next[index] === id)) return;
    if (onPathChange) onPathChange(next);
    else setPath(next);
    if (surface !== 'catalogue' || game || next.length === 0) setPacks([]);
    setTag(undefined);
    if (next[1] !== path[1]) {
      setView(undefined);
      setCamera(undefined);
    }
  }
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
  const reviewItem = (item: AssetBrowserItem): AssetBrowserReview => ({
    ...ratings.describe([item], item.name),
    media: preview?.(item, () => selection.toggle(item, true)),
  });
  const reviewCategory = ratings.ratesCategories ? reviewItem : undefined;
  const effects = useEffectsBranch(homePath, browseInput, user) ?? [];
  const categories: AssetBrowserCategory[] = [...(first?.categories ?? []), ...effects].map((category) =>
    browserCategory(category, {
      path: effects.includes(category) ? emptyPath : path,
      catalogue: catalogue.data,
      taxonomy: taxonomy.data,
      revision: `${taxonomy.dataUpdatedAt}:${result.dataUpdatedAt}`,
      browseThumbnails,
      thumbnailPending: session.isPending || Boolean(user && taxonomy.isPending),
      user,
      game,
      scope,
      open,
      review: reviewCategory,
    }),
  );
  if (sort !== 'pack') categories.sort((a, b) => (sort === 'az' ? 1 : -1) * a.label.localeCompare(b.label));
  const labels = new Map(first?.trail.map(({ id, label }) => [id, label]));
  const breadcrumbs = [
    { id: 'assets', label: 'Assets', onClick: () => open(homePath) },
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
      const rating = draft?.ratings?.[item.id]?.kind;
      if (rating) item.state = rating === 'want' ? 'allowed' : 'disliked';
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
    count > limit && !filtered ? reviewCategory?.(categoryItem(categoryPath, title, sample)) : undefined;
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
    const rated = [...(knownIds.size === count ? knownIds : [])].map((id) =>
      ratings.ratingOf({ id, packId: album.id }),
    );
    return {
      ...album,
      count,
      selected: pressed,
      selecting: selection.selecting.has(album.id),
      onOpen,
      onToggle: pick?.single ? undefined : onToggle,
      review:
        ratings.list && count <= limit
          ? {
              ...ratings.describe(album.tracks, album.title),
              previews: undefined,
              vote: shared(rated.map(({ vote }) => vote)),
              note: shared(rated.map(({ note }) => note)),
              selection: pick?.single ? undefined : { label: `Select all of ${album.title}`, pressed, onToggle },
              onApply: (vote: AssetBrowserVote | null | undefined, note?: string) =>
                selection.withGroup(group, (items) => ratings.apply([...items.values()], vote, note)),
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
  const selectionReview = selected.length ? ratings.describe(selected, `${selected.length} selected`) : undefined;
  const selectionVote = selection.vote === undefined ? selectionReview?.vote : (selection.vote ?? undefined);
  const canApply =
    !ratings.locked &&
    (selectionVote ? selectionVote === 'avoid' || !!selectionReview?.canAllow : selection.vote === null);
  const canPick = selected.every((item) => isAllowed(approved, item) && ratings.ratingOf(item).vote === 'want');
  const onPick = canPick ? pick?.onPick : undefined;
  const attach = ratings.attach;
  async function attachPicks(items: readonly AssetBrowserItem[]) {
    if (await attach?.(items)) selection.drop(items);
  }
  const finishSelection = () => {
    selection.cancel();
    applyToSelection(selectionVote ?? null);
  };
  // The bar has one check: it applies a thumb that was just chosen, and then does what the screen is for.
  const lastStep: AssetBrowserDone | undefined = pick
    ? { label: pick.label, onDone: onPick && (() => setNotice(onPick(selected) ?? '')) }
    : attach && { label: 'Attach to chat', onDone: ratings.sending ? undefined : () => void attachPicks(selected) };
  const applied =
    selection.vote === null
      ? !selected.some((item) => ratings.ratingOf(item).vote)
      : selectionVote === selectionReview?.vote;
  const done =
    lastStep && applied && !ratings.unsaved(selected)
      ? lastStep
      : ratings.list && { label: 'Apply to the selection', onDone: canApply ? finishSelection : undefined };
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
      search={screenQuery === undefined ? search.field : undefined}
      breadcrumbs={breadcrumbs}
      categories={categories}
      groups={[...groups.values()]}
      tracks={tracks}
      albums={showAlbums ? albumChoices : undefined}
      audioLayout={withAudioLayout}
      itemReview={reviewItem}
      featured={
        starters.length
          ? {
              id: 'starting-picks',
              label: 'Starting picks',
              items: starters.map((asset) => asBrowserItem(asset, approved, dislikes)),
            }
          : undefined
      }
      reviewQueue={ratings.queue}
      reviewTotals={ratings.totals}
      ratings={ratings.list}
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
        ratings.list &&
        ((items) => ({
          ...ratings.describe(items, `${items.length} selected`),
          vote: selectionVote,
          onApply: (vote, note) => applyToSelection(vote === undefined ? selection.vote : vote, note),
          // Only the check that names the slot puts something in it.
          onDoneUnchanged: pick && done === lastStep ? undefined : done?.onDone,
        }))
      }
      siblings={
        siblingOptions?.length
          ? { label: labels.get(parentPath.at(-1) ?? '') ?? 'Categories', options: siblingOptions }
          : undefined
      }
      packs={packFilter}
      facet={viewFacet}
      sort={path.length || listed ? { value: sort, onCycle: () => setSort(sorts[sort]), onChange: setSort } : undefined}
      selected={selected}
      onToggle={selection.toggle}
      onClear={selection.clear}
      selectionVote={
        !ratings.locked && selectionReview
          ? {
              vote: selectionVote,
              canAllow: selectionReview.canAllow,
              // Another tap takes a chosen thumb back, and removes one that the selection already had.
              onVote: (next) => {
                const { vote: chosen, setVote } = selection;
                if (next === selectionReview.vote) setVote(chosen === undefined ? null : undefined);
                else setVote(next === chosen ? undefined : next);
              },
            }
          : undefined
      }
      done={done}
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
