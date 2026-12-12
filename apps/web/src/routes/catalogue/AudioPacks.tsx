import { useInfiniteQuery, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState, type ReactNode, type RefObject } from 'react';
import { ApiError } from '../../lib/api/client';
import { GlassButton, GlassCheckbox, GlassDialog, GlassSegmented, GlassTextarea } from '../../components/glass';
import { AudioBrowserLayout } from '../../components/glass/AudioBrowserLayout';
import { SoundAlbum, SoundReviewButton, SoundTrack, type SoundReviewMark } from '../../components/glass/SoundAlbum';
import {
  audioSource,
  catalogueMediaUrl,
  cataloguePacks,
  cataloguePage,
  catalogueTilePage,
  previewUrl,
  type Asset,
  type Query,
} from './api';
import { useAudioTilePlayer, useCatalogueWaveform, type AudioTilePlayer } from './use-audio-preview';
import { artistName, facetValues, genreLabel, packCover, soundLength, type SoundSort } from './sound-catalog';

export type AudioCrumb = { label: string; icon?: string; onClick?(): void };
type Choices = Readonly<Record<string, 'want' | 'avoid'>>;
type SelectedSound = Pick<Asset, 'id' | 'title' | 'pack'>;
type TrackPick = { asset: SelectedSound; cover?: string };
type Picks = ReadonlyMap<string, TrackPick & { albumKey: string }>;
type AlbumMembership = { generation: string; picks: readonly TrackPick[] };
type Album = { id: string; title: string; artist?: string; cover?: string; count: number };
type BrowserCategory = { name: 'Genre' | 'Type'; query: Query; onSelect(value: string): void };
const TRACKS_PER_PAGE = 12;
const SELECTION_PAGE_SIZE = 100;
const ALBUMS_PER_PAGE = 6;
const sorts = [
  { value: 'pack', label: 'Pack', announcement: 'pack order' },
  { value: 'az', label: 'A–Z', announcement: 'A to Z' },
  { value: 'za', label: 'Z–A', announcement: 'Z to A' },
] as const;

type Props = {
  query: Query;
  breadcrumbs: readonly AudioCrumb[];
  category?: BrowserCategory;
  albumId?: string;
  onOpenAlbum?(id: string, title: string): void;
  onOpenAsset?(asset: SelectedSound): void;
  review?: { choices: Choices; onRate(assets: readonly SelectedSound[], value: 'want' | 'avoid'): void };
  onNote?(assets: readonly SelectedSound[], note: string): boolean;
  categories?: ReactNode;
};

/** New Game and Catalogue browse the same pack metadata, album cards, cached waveforms and selection controls. */
export function AudioPacks({
  query,
  breadcrumbs,
  category,
  albumId,
  onOpenAlbum,
  onOpenAsset,
  review,
  onNote,
  categories,
}: Props) {
  const catalogue = useQuery({
    queryKey: ['catalogue-packs'],
    queryFn: ({ signal }) => cataloguePacks(signal),
    staleTime: 5 * 60_000,
    retry: false,
  });
  const facets = useQuery({
    queryKey: ['catalogue-facets', query],
    queryFn: ({ signal }) => cataloguePage(query, null, signal, 1),
    enabled: !categories,
    staleTime: 60_000,
    retry: false,
  });
  const categoryOptions = useQuery({
    queryKey: ['catalogue-facets', category?.query],
    queryFn: ({ signal }) => cataloguePage(category!.query, null, signal, 1),
    enabled: !!category && !categories,
    staleTime: 60_000,
    retry: false,
  });
  const [sort, setSort] = useState<SoundSort>('pack');
  const [filterOpen, setFilterOpen] = useState(false);
  const [noteOpen, setNoteOpen] = useState(false);
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [note, setNote] = useState('');
  const [noteError, setNoteError] = useState(false);
  const [notice, setNotice] = useState('');
  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(''), 2400);
    return () => clearTimeout(timer);
  }, [notice]);
  const [packFilter, setPackFilter] = useState<string[]>([]);
  const [visible, setVisible] = useState(ALBUMS_PER_PAGE);
  const [selected, setSelected] = useState<Picks>(() => new Map());
  const [albumPicks, setAlbumPicks] = useState(() => new Map<string, AlbumMembership>());
  const selectionGeneration = useRef(0);
  const clearSelection = () => {
    selectionGeneration.current++;
    setSelected(new Map());
  };
  const player = useAudioTilePlayer();
  const { stop } = player;
  const queryKey = JSON.stringify(query);
  const kindKey = JSON.stringify(query.kind);
  useEffect(() => {
    setPackFilter([]);
    setVisible(ALBUMS_PER_PAGE);
  }, [kindKey]);
  useEffect(() => {
    stop();
  }, [stop, queryKey, albumId, packFilter, sort]);

  const packs = new Map(catalogue.data?.packs.map((pack) => [pack.id, pack]));
  const albums: Album[] = facetValues(facets.data?.facets, 'pack')
    .map(({ value: id, count }) => ({
      id,
      count,
      title: packs.get(id)?.title ?? id,
      artist: artistName(packs.get(id)?.vendor),
      cover: catalogueMediaUrl(packs.get(id)?.cover),
    }))
    .sort((a, b) => (sort === 'pack' ? a.id.localeCompare(b.id) : sortByTitle(sort, a, b)));
  const shown = albums.filter(({ id }) => (albumId ? id === albumId : !packFilter.length || packFilter.includes(id)));
  const selectedItems = [...selected.values()];
  const toggle = (picks: readonly TrackPick[], select: boolean, albumKey: string, wholeAlbum = false) =>
    setSelected((current) => {
      const next = new Map(current);
      if (wholeAlbum) {
        // A refreshed album can lose tracks. Picks made in another album or filter still belong to that selection.
        const albumIds = new Set(picks.map(({ asset }) => asset.id));
        for (const [id, pick] of current) {
          if (pick.albumKey === albumKey && !albumIds.has(id)) next.delete(id);
        }
      }
      for (const item of picks) {
        if (select) next.set(item.asset.id, { ...item, albumKey: current.get(item.asset.id)?.albumKey ?? albumKey });
        else next.delete(item.asset.id);
      }
      return next;
    });
  const rate =
    review &&
    ((value: 'want' | 'avoid') => {
      review.onRate(
        selectedItems.map(({ asset }) => asset),
        value,
      );
      clearSelection();
    });
  const categoryFacet = category?.name === 'Genre' ? 'genre' : 'type';
  const categoryValues = facetValues(categoryOptions.data?.facets, categoryFacet);
  const sortIndex = sorts.findIndex(({ value }) => value === sort);
  const sortOption = sorts[sortIndex]!;
  const nextSort = sorts[(sortIndex + 1) % sorts.length]!;
  return (
    <AudioBrowserLayout
      breadcrumbs={breadcrumbs}
      sortLabel={`Sort: ${sortOption.announcement}`}
      sortText={sort === 'pack' ? undefined : sortOption.label}
      onSort={() => setSort(nextSort.value)}
      filtersActive={filterOpen || packFilter.length > 0}
      onFilter={() => setFilterOpen(true)}
      tools={!categories}
      bar={
        selectedItems.length
          ? {
              count: selectedItems.length,
              covers: selectedItems.flatMap(({ cover }) => (cover ? [cover] : [])).slice(0, 3),
              onClear: clearSelection,
              onAllow: rate && (() => rate('want')),
              onDislike: rate && (() => rate('avoid')),
              onMessage: onNote
                ? () => {
                    // Do not let an in-flight album selection change which tracks the note describes.
                    selectionGeneration.current++;
                    setNote('');
                    setNoteError(false);
                    setNoteOpen(true);
                  }
                : onOpenAsset
                  ? () => setDetailsOpen(true)
                  : undefined,
              messageLabel: onNote ? 'Note on the selection' : 'Selected sound details',
            }
          : undefined
      }
    >
      {notice && <p role="status">{notice}</p>}
      {categories ?? (
        <>
          {facets.isPending && <p role="status">Loading assets…</p>}
          {facets.isError && (
            <p role="alert">
              Could not load sounds.{' '}
              <GlassButton size="sm" onClick={() => void facets.refetch()}>
                Retry
              </GlassButton>
            </p>
          )}
          {facets.isSuccess && !shown.length && <p>No assets found.</p>}
          {shown.slice(0, visible).map((album) => {
            const key = `${queryKey}:${album.id}`;
            return (
              <AlbumTracks
                key={key}
                query={query}
                album={album}
                sort={sort}
                player={player}
                selected={selected}
                cachedAlbum={albumPicks.get(key)}
                setCachedAlbum={(membership) =>
                  setAlbumPicks((current) => {
                    const next = new Map(current);
                    if (membership) next.set(key, membership);
                    else next.delete(key);
                    return next;
                  })
                }
                selectionGeneration={selectionGeneration}
                choices={review?.choices}
                onSelect={(picks, select, wholeAlbum) => toggle(picks, select, key, wholeAlbum)}
                onOpen={onOpenAlbum && !albumId ? () => onOpenAlbum(album.id, album.title) : undefined}
              />
            );
          })}
          {shown.length > visible && (
            <GlassButton onClick={() => setVisible((n) => n + ALBUMS_PER_PAGE)}>More albums</GlassButton>
          )}
        </>
      )}
      {filterOpen && (
        <GlassDialog title="Sort and filter" onClose={() => setFilterOpen(false)} className="ogm-audio-browser-dialog">
          <GlassSegmented
            label="Sort"
            options={sorts}
            value={sort}
            onValueChange={(value) => setSort(value as SoundSort)}
          />
          {category && categoryValues.length > 0 && (
            <div className="ogm-audio-browser-filter" role="group" aria-label={category.name}>
              <GlassButton
                size="sm"
                onClick={() => {
                  setPackFilter([]);
                  category.onSelect('');
                  setFilterOpen(false);
                }}
              >
                All
              </GlassButton>
              {categoryValues.map(({ value }) => (
                <GlassButton
                  size="sm"
                  key={value}
                  onClick={() => {
                    setPackFilter([]);
                    category.onSelect(value);
                    setFilterOpen(false);
                  }}
                >
                  {genreLabel(value)}
                </GlassButton>
              ))}
            </div>
          )}
          {!albumId && albums.length > 0 && (
            <div className="ogm-audio-browser-filter" role="group" aria-label="Packs">
              {albums.map(({ id, title }) => (
                <GlassCheckbox
                  key={id}
                  label={title}
                  checked={packFilter.includes(id)}
                  onChange={() =>
                    setPackFilter((current) =>
                      current.includes(id) ? current.filter((entry) => entry !== id) : [...current, id],
                    )
                  }
                />
              ))}
            </div>
          )}
          <GlassButton
            size="sm"
            onClick={() => {
              setSort('pack');
              setPackFilter([]);
              category?.onSelect('');
            }}
          >
            Reset
          </GlassButton>
          <GlassButton tone="info" size="sm" onClick={() => setFilterOpen(false)}>
            Done
          </GlassButton>
        </GlassDialog>
      )}
      {noteOpen && onNote && (
        <GlassDialog
          title="Note on the selection"
          onClose={() => setNoteOpen(false)}
          className="ogm-audio-browser-dialog"
        >
          <GlassTextarea
            aria-label="Note"
            value={note}
            rows={3}
            maxLength={500}
            onChange={(event) => {
              setNote(event.target.value);
              setNoteError(false);
            }}
          />
          {noteError && <p role="alert">The brief has no room for this note.</p>}
          <GlassButton
            tone="info"
            disabled={!note.trim()}
            onClick={() => {
              if (
                !onNote(
                  selectedItems.map(({ asset }) => asset),
                  note.trim(),
                )
              ) {
                setNoteError(true);
                return;
              }
              setNotice('Added to the brief');
              setNoteOpen(false);
              clearSelection();
            }}
          >
            Done
          </GlassButton>
        </GlassDialog>
      )}
      {detailsOpen && onOpenAsset && (
        <GlassDialog
          title="Selected sound details"
          onClose={() => setDetailsOpen(false)}
          className="ogm-audio-browser-dialog"
        >
          {selectedItems.map(({ asset }) => (
            <GlassButton
              key={asset.id}
              onClick={() => {
                setDetailsOpen(false);
                onOpenAsset(asset);
              }}
            >
              {asset.title}
            </GlassButton>
          ))}
          <GlassButton onClick={() => setDetailsOpen(false)}>Close</GlassButton>
        </GlassDialog>
      )}
    </AudioBrowserLayout>
  );
}

function sortByTitle(sort: SoundSort, a: { title: string }, b: { title: string }) {
  return (sort === 'za' ? -1 : 1) * a.title.localeCompare(b.title, undefined, { numeric: true });
}

type AlbumProps = {
  query: Query;
  album: Album;
  sort: SoundSort;
  player: AudioTilePlayer;
  selected: Picks;
  cachedAlbum?: AlbumMembership;
  setCachedAlbum(membership: AlbumMembership | undefined): void;
  selectionGeneration: RefObject<number>;
  choices?: Choices;
  onSelect(picks: readonly TrackPick[], select: boolean, wholeAlbum?: boolean): void;
  onOpen?(): void;
};

function AlbumTracks({
  query,
  album,
  sort,
  player,
  selected,
  cachedAlbum,
  setCachedAlbum,
  selectionGeneration,
  choices,
  onSelect,
  onOpen,
}: AlbumProps) {
  const audioSort = sort === 'az' ? 'title-asc' : sort === 'za' ? 'title-desc' : undefined;
  const filters: Query = { ...query, pack: album.id, audioSort };
  const key = ['sound-album', filters];
  const client = useQueryClient();
  const tracks = useInfiniteQuery({
    queryKey: key,
    queryFn: ({ pageParam, signal }) => cataloguePage(filters, pageParam, signal, TRACKS_PER_PAGE),
    initialPageParam: null as string | null,
    getNextPageParam: (page) => page.nextCursor ?? undefined,
    refetchOnWindowFocus: false,
    retry: false,
  });
  const [selecting, setSelecting] = useState(false);
  const [selectError, setSelectError] = useState(false);
  const selectionRequest = useRef<AbortController>(undefined);
  useEffect(() => () => selectionRequest.current?.abort(), []);
  const rows = (tracks.data?.pages.flatMap(({ assets }) => assets) ?? []).filter(
    (asset) => asset.cardType !== 'collection',
  );
  const catalogueGeneration = tracks.data?.pages[0]?.generation;
  const completeAlbum = cachedAlbum && cachedAlbum.generation === catalogueGeneration ? cachedAlbum.picks : undefined;
  const cover = album.cover ?? rows.map(previewUrl).find(Boolean);
  const knownIds = completeAlbum?.map(({ asset }) => asset.id) ?? rows.map(({ id }) => id);
  const selectedCount = knownIds.filter((id) => selected.has(id)).length;
  const all = selectedCount > 0 && selectedCount === knownIds.length && (completeAlbum || !tracks.hasNextPage);
  const selectAlbum = async () => {
    if (selectionRequest.current) return;
    setSelectError(false);
    if (completeAlbum) {
      onSelect(completeAlbum, !all, true);
      return;
    }
    const generation = selectionGeneration.current;
    const controller = new AbortController();
    const stillSelecting = () => !controller.signal.aborted && selectionGeneration.current === generation;
    selectionRequest.current = controller;
    setSelecting(true);
    try {
      const byId = new Map<string, SelectedSound>(rows.map((asset) => [asset.id, asset]));
      let cursor = tracks.data?.pages.at(-1)?.nextCursor;
      const seen = new Set<string>();
      while (cursor && stillSelecting()) {
        if (seen.has(cursor)) throw new Error('Repeated audio results cursor');
        seen.add(cursor);
        const page = await catalogueTilePage(filters, cursor, controller.signal, SELECTION_PAGE_SIZE);
        for (const asset of page.assets) if (asset.cardType !== 'collection') byId.set(asset.id, asset);
        cursor = page.nextCursor;
      }
      if (!stillSelecting()) return;
      const picks = [...byId.values()].map((asset) => ({ asset, cover }));
      if (catalogueGeneration !== undefined) setCachedAlbum({ generation: catalogueGeneration, picks });
      onSelect(picks, !all, true);
    } catch (error) {
      if (!stillSelecting()) return;
      if (error instanceof ApiError && error.status === 409) {
        setCachedAlbum(undefined);
        void client.resetQueries({ queryKey: key, exact: true });
      }
      setSelectError(true);
    } finally {
      if (selectionRequest.current === controller && !controller.signal.aborted) {
        selectionRequest.current = undefined;
        setSelecting(false);
      }
    }
  };
  const toggleTrack = (asset: Asset) => {
    const request = selectionRequest.current;
    if (request) {
      selectionRequest.current = undefined;
      request.abort();
      setSelecting(false);
    }
    onSelect([{ asset, cover }], !selected.has(asset.id));
  };
  return (
    <SoundAlbum
      title={album.title}
      subtitle={album.artist}
      cover={cover}
      coverTint={packCover(album.id)}
      count={album.count}
      onOpen={onOpen}
      actions={
        <SoundReviewButton
          title={album.title}
          mark={all ? 'selected' : selectedCount ? 'mixed' : 'empty'}
          disabled={selecting || !rows.length}
          onToggle={() => void selectAlbum()}
        />
      }
    >
      {tracks.isPending && <p role="status">Loading…</p>}
      {tracks.isError && !tracks.isFetchNextPageError && (
        <p role="alert">
          Tracks are unavailable.{' '}
          <GlassButton size="sm" onClick={() => void tracks.refetch()}>
            Retry
          </GlassButton>
        </p>
      )}
      {selectError && <p role="alert">Could not select this album. Try again.</p>}
      {rows.map((asset) => (
        <AlbumTrack
          key={asset.id}
          asset={asset}
          cover={cover}
          player={player}
          selected={selected.has(asset.id)}
          choice={choices?.[asset.id]}
          onToggle={() => toggleTrack(asset)}
        />
      ))}
      {(tracks.hasNextPage || tracks.isFetchNextPageError) && (
        <GlassButton
          size="sm"
          disabled={tracks.isFetchingNextPage}
          onClick={() => {
            if (tracks.error instanceof ApiError && tracks.error.status === 409)
              void client.resetQueries({ queryKey: key, exact: true });
            else void tracks.fetchNextPage({ cancelRefetch: false });
          }}
        >
          {tracks.isFetchNextPageError ? 'Retry' : 'More tracks'}
        </GlassButton>
      )}
    </SoundAlbum>
  );
}

function AlbumTrack({
  asset,
  cover,
  player,
  selected,
  choice,
  onToggle,
}: {
  asset: Asset;
  cover?: string;
  player: AudioTilePlayer;
  selected: boolean;
  choice?: 'want' | 'avoid';
  onToggle(): void;
}) {
  const row = useRef<HTMLDivElement>(null);
  const [visible, setVisible] = useState(() => typeof IntersectionObserver === 'undefined');
  const playing = player.playing === asset.id;
  const peaks = useCatalogueWaveform(asset, visible || playing);
  const url = asset.waveform ? catalogueMediaUrl(asset.waveform.source) : audioSource(asset);
  useEffect(() => {
    const element = row.current;
    if (!element || typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver(([entry]) => setVisible(Boolean(entry?.isIntersecting)), {
      rootMargin: '100px',
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  const mark: SoundReviewMark = selected
    ? 'selected'
    : choice === 'want'
      ? 'allowed'
      : choice === 'avoid'
        ? 'disliked'
        : 'empty';
  return (
    <SoundTrack
      title={asset.title}
      trackRef={row}
      cover={cover}
      coverTint={packCover(asset.pack.id)}
      duration={soundLength(asset.durationSeconds)}
      peaks={peaks}
      current={player.current === asset.id}
      playing={playing}
      progress={player.current === asset.id ? player.progress : 0}
      onPlay={url ? () => player.toggle(asset.id, url) : undefined}
      selected={selected}
      disliked={choice === 'avoid'}
      onSelect={onToggle}
      actions={<SoundReviewButton title={asset.title} mark={mark} onToggle={onToggle} />}
    />
  );
}
