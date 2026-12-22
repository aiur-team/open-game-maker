import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { SLOT_ASSET_LIMIT } from '@ogm/contracts/browser';
import { editorAssetCompatible } from '../../features/editor/editor-asset-compatibility';
import { ApiError, api } from '../../lib/api/client';
import { useSession } from '../../lib/api/session';
import { cataloguePacks, catalogueWaveform, showcaseThumb, type Asset } from '../../routes/catalogue/api';
import { useCatalog } from '../../routes/new/catalog';
import { GlassAssetBrowser, GlassButton } from '../glass';
import { itemImage } from '../glass/asset-browser/AssetBrowserCards';
import type {
  AssetBrowserAlbum,
  AssetBrowserCategory,
  AssetBrowserFacet,
  AssetBrowserGroup,
  AssetBrowserItem,
  AssetBrowserReview,
  AssetBrowserReviewQueue,
  AssetBrowserScope,
  AssetBrowserSort,
  AssetBrowserSurface,
  AssetBrowserVote,
} from '../glass/asset-browser/types';
import { asBrowserItem, browserAllowed, browserPage, isAllowed, type AllowlistResult, type BrowseParams } from './data';
import { countVotes, useLocalReviews } from './local-reviews';
import { categoryTaxonomyThumbnail, globalTaxonomyThumbnail, thumbnailTaxonomyPath } from './taxonomy-thumbnails';
import { useBrowserThumbnails } from './use-browser-thumbnails';

export type SoundReview = Pick<AssetBrowserItem, 'id' | 'name' | 'image'> & {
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
const icons: Record<string, string> = {
  visual: 'art',
  audio: 'audio',
  animation: 'animation',
  tools: 'adjust',
  pixel: 'sprite',
  lowpoly: 'model',
  hd: 'model',
  flat2d: 'sprite',
};
const reviewPreviews = (items: readonly AssetBrowserItem[]) =>
  items.some((item) => item.image)
    ? items.map((item) => ({ id: item.id, image: itemImage(item), icon: item.kind }))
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
const selectionLimit = SLOT_ASSET_LIMIT; // One change to a game can take the whole selection.
type AlbumMembership = { generation?: string; ids: ReadonlySet<string> };

export function AssetBrowser({
  surface = 'catalogue',
  game,
  query = '',
  use = 'all',
  kinds,
  initialPath = emptyPath,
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
  const path = onPathChange ? initialPath : localPath;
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
  const [selected, setSelected] = useState(initialSelection);
  const selectedRef = useRef(selected);
  const selectionOrigins = useRef(new Map<string, string>());
  const albumRequest = useRef<AbortController | null>(null);
  const albumMemberships = useRef(new Map<string, Map<string, AlbumMembership>>());
  const [selectingAlbum, setSelectingAlbum] = useState<string>();
  // The editor's picks sheet unmounts on close; its unsent reviews wait for it under the game.
  const local = useLocalReviews(
    reviewDraftKey ?? (surface === 'picks' && game ? `picks:${game.id}` : undefined),
    selectionLimit,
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
  const showAlbums =
    withAudioLayout &&
    path[0] === 'audio' &&
    (listed || path.length >= 3 || !!query.trim() || packs.length > 0 || assetTypes.length > 0);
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
    results: listed || showAlbums || query.trim() || assetTypes.length || tag ? true : undefined,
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
  const availablePacks = useQuery({
    queryKey: ['asset-browser-packs', user, game?.id, { ...browseInput, packs: undefined }],
    queryFn: ({ signal }) => browserPage({ ...browseInput, packs: undefined, facetsOnly: true }, undefined, signal),
    enabled: enabled && packs.length > 0,
    staleTime: 30_000,
    retry: false,
  });
  const parentPath = path.slice(0, -1);
  const parentInput = { path: parentPath, kinds, use: browseInput.use, allowed: browseInput.allowed };
  const siblings = useQuery({
    queryKey: ['asset-browser-siblings', user, game?.id, parentInput],
    queryFn: ({ signal }) => browserPage(parentInput, undefined, signal),
    enabled: enabled && !editorKind && path.length > 1,
    staleTime: 30_000,
    retry: false,
  });
  const catalogue = useCatalog();
  const recovery = useRef('');
  const queryId = JSON.stringify(queryKey);
  // Sorting and opening the same album leave the matching track IDs unchanged.
  const albumScope = JSON.stringify([user, game?.id, { ...browseInput, path: path.slice(0, 3), sort: undefined }]);
  const generation = result.data?.pages[0]?.generation;
  useEffect(() => () => albumRequest.current?.abort(), [queryId, generation]);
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

  function choose(items: readonly AssetBrowserItem[], albumKey?: string) {
    const retained = new Set(items.map(({ id }) => id));
    for (const id of selectionOrigins.current.keys()) {
      if (!retained.has(id)) selectionOrigins.current.delete(id);
    }
    if (albumKey) {
      const previous = new Set(selectedRef.current.map(({ id }) => id));
      for (const { id } of items) {
        if (!previous.has(id)) selectionOrigins.current.set(id, albumKey);
      }
    }
    selectedRef.current = items;
    setSelected(items);
    onSelectionChange?.(items);
  }
  function applyLocalReview(
    items: readonly AssetBrowserItem[],
    vote: AssetBrowserVote | null | undefined,
    note?: string,
  ) {
    if (local.apply(items, vote, note)) return true;
    setNotice(`Send your current reviews before adding more than ${selectionLimit}`);
    return false;
  }
  function describeLocalReview(items: readonly AssetBrowserItem[], title: string): AssetBrowserReview {
    const current = items.map((item) => ({
      vote:
        reviews[item.id]?.vote === null
          ? undefined
          : (reviews[item.id]?.vote ??
            (item.state === 'allowed' ? 'want' : item.state === 'disliked' ? 'avoid' : undefined)),
      note: reviews[item.id]?.note ?? item.dislike?.note,
    }));
    const first = current[0];
    return {
      title,
      vote: first && current.every(({ vote }) => vote === first.vote) ? first.vote : undefined,
      note: first && current.every(({ note }) => note === first.note) ? first.note : undefined,
      canAllow: items.every((item) => item.canAllow !== false),
      readOnly: sendingReviews,
      previews: reviewPreviews(items),
      onApply: async (vote, note) => applyLocalReview(items, vote, note),
    };
  }
  function open(next: readonly string[]) {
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
      const resolved = new Set(items.map(({ id }) => id));
      if (!pick || action === 'dislike') choose(selectedRef.current.filter(({ id }) => !resolved.has(id)));
      setNotice(action === 'allow' ? 'Allowed for this game' : 'Marked as disliked');
      if (action === 'allow') onApproved?.();
    },
  });
  const first = result.data?.pages[0];
  const packMetadata = new Map(packList.data?.packs.map((pack) => [pack.id, pack]));
  const packTitle = (id: string) => packMetadata.get(id)?.title;
  const categories: AssetBrowserCategory[] = (first?.categories ?? []).map((category) => {
    const samples = category.samples.map((asset) => asBrowserItem(asset));
    const sample = samples[0];
    const set = catalogue.data?.flatMap(({ sets }) => sets).find(({ id }) => id === category.id);
    const firstStop = set?.showcase?.stops[0];
    const scene = firstStop?.region?.posterUrl ?? firstStop?.tileFallbackUrl;
    const categoryPath = [...path, category.id];
    // Kevin (#2538): the top categories show line icons, not pictures.
    const art = path.length > 0;
    const thumbnailPath = browseThumbnails ? thumbnailTaxonomyPath(categoryPath) : undefined;
    return {
      ...category,
      icon: icons[category.id] ?? sample?.kind,
      subtitle: category.packs === 1 ? '1 pack' : `${category.packs} packs`,
      thumb: path.length ? showcaseThumb(scene) : undefined,
      thumbnail:
        art && user && thumbnailPath
          ? game
            ? categoryTaxonomyThumbnail(taxonomy.data, game.id, scope, thumbnailPath)
            : globalTaxonomyThumbnail(taxonomy.data, categoryPath)
          : undefined,
      thumbnailRevision: `${taxonomy.dataUpdatedAt}:${result.dataUpdatedAt}`,
      thumbnailPending: Boolean(art && thumbnailPath && (session.isPending || (user && taxonomy.isPending))),
      images: samples.flatMap((item) => (art && item.image ? [{ src: item.image, mode: item.imageMode }] : [])),
      varied: path.length === 0,
      waveform: path.length && sample?.audio ? (sample.audio.waveform ?? []) : undefined,
      review: localReviewEnabled
        ? describeLocalReview(
            [
              {
                id: `category:${categoryPath.join('/')}`,
                categoryPath,
                name: category.label,
                image: art ? sample?.image : undefined,
              },
            ],
            category.label,
          )
        : undefined,
      onClick: () => open(categoryPath),
    };
  });
  if (sort !== 'pack') categories.sort((a, b) => (sort === 'az' ? 1 : -1) * a.label.localeCompare(b.label));
  const labels = new Map(first?.trail.map(({ id, label }) => [id, label]));
  const breadcrumbs = [
    { id: 'assets', label: 'Assets', onClick: () => open([]) },
    ...path.map((id, index) => ({
      id,
      label: labels.get(id) ?? packTitle(id) ?? titleOf(id),
      onClick: () => open(path.slice(0, index + 1)),
    })),
  ];
  const assets = new Map(
    result.data?.pages.flatMap((page) =>
      page.assets
        .filter((asset) => !editorKind || editorAssetCompatible(asset, editorKind, editorRig))
        .map((asset) => [asset.id, asset] as const),
    ),
  );
  const dislikes = new Map(allowlist.data?.dislikes?.map((entry) => [entry.id, entry]));
  const tracks: AssetBrowserItem[] = [];
  const albumGroups = new Map<string, AssetBrowserAlbum & { tracks: AssetBrowserItem[] }>();
  const groups = new Map<string, AssetBrowserGroup & { items: AssetBrowserItem[] }>();
  for (const asset of assets.values()) {
    const item = asBrowserItem(asset, approved, dislikes);
    const localReview = reviews[item.id];
    if (localReview) {
      item.review = localReview.vote;
      item.note = localReview.note;
    }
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
          album = { id, title, artist: packMetadata.get(id)?.vendor, count: first?.packs[id] ?? 0, tracks: [] };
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
  const albumChoices = [...albumGroups.values()].map((album) => {
    const count = Math.max(album.count, album.tracks.length);
    const previous = albumMemberships.current.get(albumScope)?.get(album.id);
    const knownIds =
      previous && previous.generation === generation ? previous.ids : new Set(album.tracks.map(({ id }) => id));
    const selectedCount = selected.filter(({ id }) => knownIds.has(id)).length;
    const pressed: AssetBrowserAlbum['selected'] = selectedCount === count ? true : selectedCount > 0 ? 'mixed' : false;
    const onToggle = () =>
      withAlbumItems(album, count, (items) => {
        const current = selectedRef.current.filter(
          ({ id, packId }) => packId !== album.id || selectionOrigins.current.get(id) !== albumScope || items.has(id),
        );
        const selectedIds = new Set(current.map(({ id }) => id));
        const all = [...items.keys()].every((id) => selectedIds.has(id));
        const next = all
          ? current.filter(({ id }) => !items.has(id))
          : [...current, ...[...items.values()].filter(({ id }) => !selectedIds.has(id))];
        if (next.length > selectionLimit) {
          setNotice(`Select up to ${selectionLimit} tracks at a time`);
          return false;
        }
        choose(next, albumScope);
      });
    const ratings = [...knownIds].map((id) =>
      onSoundRate ? soundRatings?.[id] : { kind: reviews[id]?.vote ?? undefined, note: reviews[id]?.note },
    );
    const firstRating = ratings[0];
    const initialVote =
      knownIds.size === count && ratings.every((rating) => rating?.kind === firstRating?.kind)
        ? firstRating?.kind
        : undefined;
    const initialNote =
      knownIds.size === count && ratings.every((rating) => rating?.note === firstRating?.note)
        ? firstRating?.note
        : undefined;
    return {
      ...album,
      count,
      selected: pressed,
      selecting: selectingAlbum === album.id,
      onOpen: path.length === 3 && !query.trim() ? () => open([...path, album.id]) : undefined,
      onToggle: pick?.single ? undefined : onToggle,
      review:
        onSoundRate || localReviewEnabled
          ? {
              title: album.title,
              vote: initialVote,
              note: initialNote,
              canAllow: true,
              readOnly: soundReviewsLocked || sendingReviews,
              selection: { label: `Select all of ${album.title}`, pressed, onToggle },
              onApply: (kind: AssetBrowserVote | null | undefined, note?: string) =>
                withAlbumItems(album, count, (items) =>
                  onSoundRate
                    ? onSoundRate([...items.values()], kind, note)
                    : applyLocalReview([...items.values()], kind, note),
                ),
            }
          : undefined,
    };
  });
  if (sort !== 'pack') albumChoices.sort((a, b) => (sort === 'az' ? 1 : -1) * a.title.localeCompare(b.title));

  async function withAlbumItems(
    album: AssetBrowserAlbum,
    count: number,
    apply: (items: ReadonlyMap<string, AssetBrowserItem>) => void | boolean,
  ) {
    if (albumRequest.current) return false;
    if (count > selectionLimit) {
      setNotice(`Select up to ${selectionLimit} tracks at a time`);
      return false;
    }
    const controller = new AbortController();
    albumRequest.current = controller;
    setSelectingAlbum(album.id);
    try {
      const items = new Map(album.tracks.map((item) => [item.id, item]));
      if (items.size < count) {
        // Fetch the rest of this pack under the same catalogue filters before changing the selection.
        items.clear();
        let cursor: string | undefined;
        const requested = new Set<string>();
        do {
          const page = await browserPage(
            { ...browseInput, packs: [album.id], results: true, includeWaveforms: false },
            cursor,
            controller.signal,
          );
          if (controller.signal.aborted) return false;
          if (page.generation !== generation) {
            void client.resetQueries({ queryKey, exact: true });
            setNotice('The catalogue changed. Try selecting the album again.');
            return false;
          }
          for (const asset of page.assets) {
            const item = asBrowserItem(asset);
            if (asset.pack.id === album.id && item.audio) items.set(asset.id, item);
          }
          cursor = page.nextCursor ?? undefined;
          if (items.size > selectionLimit || (cursor && (requested.has(cursor) || requested.size >= 2))) {
            setNotice(`Select up to ${selectionLimit} tracks at a time`);
            return false;
          }
          if (!cursor) break;
          requested.add(cursor);
        } while (!controller.signal.aborted);
      }
      if (controller.signal.aborted || !items.size) return false;
      const applied = apply(items) !== false;
      if (applied) {
        const cached = albumMemberships.current.get(albumScope) ?? new Map<string, AlbumMembership>();
        cached.set(album.id, { generation, ids: new Set(items.keys()) });
        albumMemberships.current.set(albumScope, cached);
      }
      return applied;
    } catch {
      if (!controller.signal.aborted) setNotice('Could not select this album. Try again.');
      return false;
    } finally {
      albumRequest.current = null;
      setSelectingAlbum(undefined);
    }
  }
  const packCounts = availablePacks.data?.packs ?? first?.packs ?? {};
  const packOptions = Object.keys(packCounts).sort((a, b) => (packTitle(a) ?? a).localeCompare(packTitle(b) ?? b));
  for (const id of packs) if (!packOptions.includes(id)) packOptions.push(id);
  const packFacet: AssetBrowserFacet | undefined =
    path.length && packOptions.length
      ? {
          label: 'Packs',
          options: [
            ...packOptions.map((id) => ({
              id,
              label: packTitle(id) ?? id,
              count: packCounts[id],
              selected: packs.includes(id),
              onClick: () =>
                setPacks((current) =>
                  current.includes(id)
                    ? current.filter((pack) => pack !== id)
                    : current.length < 50
                      ? [...current, id]
                      : current,
                ),
            })),
            ...(packOptions.length > 1 && (first?.tags?.['use:tabletop'] || tag === 'use:tabletop')
              ? [
                  {
                    id: 'use:tabletop',
                    label: 'Tabletop assets',
                    selected: tag === 'use:tabletop',
                    onClick: () => setTag((current) => (current === 'use:tabletop' ? undefined : 'use:tabletop')),
                  },
                ]
              : []),
          ],
        }
      : undefined;
  const viewFacet: AssetBrowserFacet | undefined =
    path[0] === 'visual' && path[1] === 'pixel' && path.length === 2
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
  const canReviewSelection = localReviewEnabled && (surface === 'newgame' || !!game);
  const hasSelectionVotes = (onSoundRate && !soundReviewsLocked) || canRate || (canReviewSelection && !game);
  const siblingOptions = siblings.data?.categories.map(({ id, label }) => ({
    id,
    label,
    selected: path.at(-1) === id,
    onClick: () => open([...parentPath, id]),
  }));
  const rateSound = (items: readonly AssetBrowserItem[], kind: 'want' | 'avoid') => {
    const vote = items.every(({ id }) => soundRatings?.[id]?.kind === kind) ? null : kind;
    if (onSoundRate?.(items, vote) === false) return;
    const rated = new Set(items.map(({ id }) => id));
    choose(selectedRef.current.filter(({ id }) => !rated.has(id)));
  };
  const rateSelection = (items: readonly AssetBrowserItem[], vote: AssetBrowserVote) => {
    albumRequest.current?.abort();
    if (onSoundRate && !soundReviewsLocked) {
      rateSound(items, vote);
      return;
    }
    if (!canReviewSelection) {
      rating.mutate({ action: vote === 'want' ? 'allow' : 'dislike', items });
      return;
    }
    if (!applyLocalReview(items, vote)) return;
    choose([]);
    setNotice(`${items.length} thumbs ${vote === 'want' ? 'up' : 'down'}`);
  };
  const openAsset = onOpenAsset
    ? (item: AssetBrowserItem) => {
        const asset = assets.get(item.id);
        if (asset) onOpenAsset(asset, path[1] === 'lowpoly' ? camera : undefined);
      }
    : undefined;
  const reviewTotals = countVotes([
    ...Object.values(reviews).map(({ vote }) => vote),
    ...Object.values(soundRatings ?? {}).map(({ kind }) => kind),
  ]);
  const pendingReviews = local.pending;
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
      if (surface !== 'newgame') choose([]);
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
      {result.isSuccess && !categories.length && !assets.size && <p>No assets found.</p>}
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
      trackReview={
        onSoundRate
          ? (item) => ({
              title: item.name,
              vote: soundRatings?.[item.id]?.kind,
              note: soundRatings?.[item.id]?.note,
              canAllow: item.canAllow !== false,
              readOnly: soundReviewsLocked,
              onApply: (kind, note) => onSoundRate([item], kind, note),
              onDetails: openAsset ? () => openAsset(item) : undefined,
            })
          : localReviewEnabled
            ? (item) => ({ ...describeLocalReview([item], item.name), onDetails: openAsset && (() => openAsset(item)) })
            : undefined
      }
      itemReview={localReviewEnabled ? (item) => describeLocalReview([item], item.name) : undefined}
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
                up: pendingReviews.filter(({ vote }) => vote === 'want').length,
                down: pendingReviews.filter(({ vote }) => vote === 'avoid').length,
                notes: pendingReviews.filter(({ note }) => !!note).length,
                count: pendingReviews.length,
                destination: 'the agent',
                disabled: sendingReviews || (!!game && !canRate),
                onSend: () => void sendLocalReviews(),
              }
            : undefined
      }
      reviewTotals={reviewTotals}
      onReviewOpen={() => albumRequest.current?.abort()}
      onSelectionNote={
        onSoundRate
          ? (items) => ({
              title: `${items.length} selected`,
              canAllow: items.every((item) => item.canAllow !== false),
              readOnly: soundReviewsLocked,
              previews: reviewPreviews(items),
              onApply: (kind, note) => {
                if (onSoundRate(items, kind, note) === false) return false;
                choose([]);
              },
              onDoneUnchanged: onAttach && (() => onAttach(items)),
            })
          : canReviewSelection
            ? (items) => ({
                ...describeLocalReview(items, `${items.length} selected`),
                onApply: (vote, note) => {
                  if (applyLocalReview(items, vote, note)) choose([]);
                  else return false;
                },
                onDoneUnchanged: () => void attachPicks?.(items),
              })
            : undefined
      }
      siblings={
        siblingOptions?.length
          ? { label: labels.get(parentPath.at(-1) ?? '') ?? 'Categories', options: siblingOptions }
          : undefined
      }
      packs={packFacet}
      facet={viewFacet}
      sort={path.length ? { value: sort, onCycle: () => setSort(sorts[sort]), onChange: setSort } : undefined}
      selected={selected}
      onToggle={(item) => {
        albumRequest.current?.abort();
        if (selected.some(({ id }) => id === item.id)) choose(selected.filter(({ id }) => id !== item.id));
        else if (pick?.single) choose([item]);
        else if (selected.length < selectionLimit)
          choose([...selected, item], item.audio && item.packId ? albumScope : undefined);
      }}
      onClear={() => {
        albumRequest.current?.abort();
        choose([]);
      }}
      onAllow={hasSelectionVotes && !canPick ? (items) => rateSelection(items, 'want') : undefined}
      onRestore={canRate ? (items) => rating.mutate({ action: 'allow', items }) : undefined}
      onDislike={hasSelectionVotes ? (items) => rateSelection(items, 'avoid') : undefined}
      onAttach={attachPicks && ((items) => void attachPicks(items))}
      pick={pick && { ...pick, disabled: !canPick, onPick: (items) => setNotice(pick.onPick(items) ?? '') }}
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
