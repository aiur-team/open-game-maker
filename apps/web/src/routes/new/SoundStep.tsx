import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { createPortal } from 'react-dom';
import { useInfiniteQuery, useQuery } from '@tanstack/react-query';

import {
  CatalogueIcon,
  CatalogueSearch,
  GlassButton,
  GlassCheckbox,
  GlassMenuItem,
  GlassOrb,
  GlassSegmented,
  GlassSheet,
  GlassWantButtons,
} from '../../components/glass';
import { audioSource, cataloguePacks, cataloguePage, type Asset } from '../catalogue/api';
import { toggleAdjustChoice, type AdjustChoice, type AdjustSelection } from './adjust-selection';
import {
  defaultSoundFilters,
  facetValues,
  genreFacet,
  genreLabel,
  groupSoundPacks,
  packCover,
  soundArtists,
  soundLength,
  soundQuery,
  type SoundFilters,
  type SoundPack,
  type SoundSort,
  type SoundType,
} from './sound-catalog';
import './sound-step.css';

const TYPES: { value: SoundType; label: string }[] = [
  { value: 'all', label: 'All' },
  { value: 'music', label: 'Music' },
  { value: 'sfx', label: 'Effects' },
];
const SORTS: { value: SoundSort; label: string }[] = [
  { value: 'az', label: 'A–Z' },
  { value: 'artist', label: 'Artist' },
  { value: 'length', label: 'Length' },
];
/** Packs opened at once when a search or genre narrows the list, so the matching songs show without a tap. */
const OPEN_WHEN_FILTERED = 3;

type Player = { playing: string | null; toggle(id: string, url: string): void };

/**
 * The New Game Sound step (core #1693, Kevin's round-2 pick "A list"): every owned song and sound effect by artist and
 * pack, with search, type, genre and artist filters, a play preview per track and like/dislike. A like or dislike is
 * an asset-level want/avoid on the same selection the Adjust step edits, so it is saved with the game like the rest.
 */
export function SoundStep({
  selection,
  onChange,
}: {
  selection: AdjustSelection;
  onChange(selection: AdjustSelection): void;
}) {
  const [words, setWords] = useState('');
  const [filters, setFilters] = useState<SoundFilters>(defaultSoundFilters);
  const [sheet, setSheet] = useState(false);
  const [open, setOpen] = useState<Set<string>>(() => new Set());
  const query = useMemo(() => soundQuery(filters, words), [filters, words]);
  const facets = useQuery({
    queryKey: ['new-sound-facets', query],
    queryFn: ({ signal }) => cataloguePage(query, null, signal, 1),
    placeholderData: (previous) => previous,
    retry: false,
  });
  const packs = useQuery({
    queryKey: ['catalogue-packs'],
    queryFn: ({ signal }) => cataloguePacks(signal),
    staleTime: 5 * 60_000,
    retry: false,
  });
  const artists = useMemo(
    () => groupSoundPacks(facets.data?.facets, packs.data?.packs ?? [], filters),
    [facets.data, packs.data, filters],
  );
  const filtered = Boolean(words.trim() || filters.genres.length);
  const firstPacks = artists
    .flatMap((artist) => artist.packs)
    .slice(0, OPEN_WHEN_FILTERED)
    .map(({ id }) => id)
    .join('\n');
  useEffect(() => {
    setOpen(new Set(filtered && firstPacks ? firstPacks.split('\n') : []));
  }, [filtered, firstPacks]);

  const audio = useRef<HTMLAudioElement | null>(null);
  const [playing, setPlaying] = useState<string | null>(null);
  useEffect(() => () => audio.current?.pause(), []);
  const player: Player = {
    playing,
    toggle(id, url) {
      audio.current ??= new Audio();
      const element = audio.current;
      element.onended = () => setPlaying(null);
      if (playing === id) {
        element.pause();
        setPlaying(null);
        return;
      }
      element.src = url;
      element.currentTime = 0;
      setPlaying(id);
      element.play().catch(() => setPlaying((current) => (current === id ? null : current)));
    },
  };
  const choose = (id: string, choice: AdjustChoice) => onChange(toggleAdjustChoice(selection, 'asset', id, choice));

  const genre = filters.genres[0];
  const artist = filters.artists[0];
  return (
    <div className="new-sound">
      <div className="new-sound-tools">
        <CatalogueSearch
          searchLabel="Search music and sound effects"
          dictateLabel="Dictate"
          value={words}
          onChange={setWords}
        />
        <div className="new-sound-filters">
          <GlassSegmented
            label="Type"
            value={filters.type === 'sfx' ? 'sfx' : 'music'}
            options={TYPES.slice(1)}
            onValueChange={(type) => setFilters({ ...filters, type: type as SoundType, genres: [] })}
          />
          <GlassButton
            className="new-sound-drop"
            aria-pressed={Boolean(artist)}
            aria-haspopup="dialog"
            aria-label={`Artist: ${artist ?? 'Artist'}`}
            onClick={() => setSheet(true)}
          >
            <span className="new-sound-drop-label">{artist ?? 'Artist'}</span>
            <CatalogueIcon name="chevronDown" size={16} />
          </GlassButton>
          <GlassButton
            className="new-sound-drop"
            aria-pressed={Boolean(genre)}
            aria-haspopup="dialog"
            aria-label={`Genre: ${genre ? genreLabel(genre) : 'Genre'}`}
            onClick={() => setSheet(true)}
          >
            <span className="new-sound-drop-label">{genre ? genreLabel(genre) : 'Genre'}</span>
            <CatalogueIcon name="chevronDown" size={16} />
          </GlassButton>
          <GlassButton
            className="new-sound-drop new-sound-sort"
            aria-haspopup="dialog"
            aria-label={`Sort: ${SORTS.find(({ value }) => value === filters.sort)!.label}`}
            onClick={() => setSheet(true)}
          >
            <CatalogueIcon name="sort" size={20} />
          </GlassButton>
        </div>
      </div>
      <div className="new-sound-list" aria-busy={facets.isFetching}>
        {facets.isPending || packs.isPending ? (
          <p role="status">Loading sounds…</p>
        ) : facets.isError || packs.isError ? (
          <p role="alert">
            Sounds are unavailable.{' '}
            <GlassButton
              onClick={() => {
                void facets.refetch();
                void packs.refetch();
              }}
            >
              Retry
            </GlassButton>
          </p>
        ) : artists.length === 0 ? (
          <p>No sounds match.</p>
        ) : (
          artists.map((group) => (
            <section className="new-sound-artist" aria-label={group.name} key={group.name}>
              <h2 className="new-sound-artist-name">{group.name}</h2>
              {group.packs.map((pack) => (
                <SoundPackGroup
                  key={pack.id}
                  pack={pack}
                  query={query}
                  sort={filters.sort}
                  expanded={open.has(pack.id)}
                  onToggle={() =>
                    setOpen((current) => {
                      const next = new Set(current);
                      if (!next.delete(pack.id)) next.add(pack.id);
                      return next;
                    })
                  }
                  player={player}
                  choices={selection.asset}
                  onChoice={choose}
                />
              ))}
            </section>
          ))
        )}
      </div>
      {sheet && (
        <SoundFilterSheet
          filters={filters}
          genres={facetValues(facets.data?.facets, genreFacet(filters.type)).map(({ value }) => value)}
          artists={soundArtists(facets.data?.facets, packs.data?.packs ?? [])}
          onApply={(next) => {
            setFilters(next);
            setSheet(false);
          }}
          onClose={() => setSheet(false)}
        />
      )}
    </div>
  );
}

function SoundPackGroup({
  pack,
  query,
  sort,
  expanded,
  onToggle,
  player,
  choices,
  onChoice,
}: {
  pack: SoundPack;
  query: ReturnType<typeof soundQuery>;
  sort: SoundSort;
  expanded: boolean;
  onToggle(): void;
  player: Player;
  choices: Readonly<Record<string, AdjustChoice>>;
  onChoice(id: string, choice: AdjustChoice): void;
}) {
  const packQuery = { ...query, pack: pack.id };
  const tracks = useInfiniteQuery({
    queryKey: ['new-sound-tracks', packQuery],
    queryFn: ({ pageParam, signal }) => cataloguePage(packQuery, pageParam, signal, 48),
    initialPageParam: null as string | null,
    getNextPageParam: (page) => page.nextCursor,
    enabled: expanded,
    retry: false,
  });
  const rows = useMemo(() => {
    const assets = [
      ...new Map(
        (tracks.data?.pages.flatMap((page) => page.assets) ?? [])
          .filter((asset) => asset.cardType !== 'collection')
          .map((asset) => [asset.id, asset]),
      ).values(),
    ];
    return sort === 'length'
      ? assets.sort((a, b) => (a.durationSeconds ?? Infinity) - (b.durationSeconds ?? Infinity))
      : sort === 'az'
        ? assets.sort((a, b) => a.title.localeCompare(b.title, undefined, { numeric: true }))
        : assets;
  }, [tracks.data, sort]);
  return (
    <section className="new-sound-pack" aria-label={pack.title}>
      <GlassMenuItem className="new-sound-pack-head" aria-expanded={expanded} onClick={onToggle}>
        <span
          className="new-sound-cover"
          aria-hidden="true"
          style={{ '--cover': packCover(pack.id) } as CSSProperties & { '--cover': string }}
        >
          <CatalogueIcon name="music" size={24} />
        </span>
        <span className="new-sound-pack-title">{pack.title}</span>
        <span className="new-sound-count">{pack.count}</span>
      </GlassMenuItem>
      {expanded &&
        (tracks.isPending ? (
          <p role="status">Loading…</p>
        ) : tracks.isError && !tracks.data ? (
          <p role="alert">
            Songs are unavailable. <GlassButton onClick={() => void tracks.refetch()}>Retry</GlassButton>
          </p>
        ) : (
          <>
            {rows.map((asset) => (
              <SoundRow
                key={asset.id}
                asset={asset}
                player={player}
                choice={choices[asset.id]}
                onChoice={(choice) => onChoice(asset.id, choice)}
              />
            ))}
            {tracks.hasNextPage && (
              <GlassButton
                className="new-sound-more"
                disabled={tracks.isFetchingNextPage}
                onClick={() => void tracks.fetchNextPage()}
              >
                More
              </GlassButton>
            )}
          </>
        ))}
    </section>
  );
}

function SoundRow({
  asset,
  player,
  choice,
  onChoice,
}: {
  asset: Asset;
  player: Player;
  choice: AdjustChoice | undefined;
  onChoice(choice: AdjustChoice): void;
}) {
  const url = audioSource(asset);
  const playing = player.playing === asset.id;
  return (
    <div className="new-sound-row">
      <GlassOrb
        className="new-sound-play"
        size="sm"
        tone={playing ? 'live' : 'glass'}
        aria-label={`${playing ? 'Pause' : 'Play'} ${asset.title}`}
        aria-pressed={playing}
        disabled={!url}
        onClick={() => url && player.toggle(asset.id, url)}
      >
        <CatalogueIcon name={playing ? 'pause' : 'play'} size={16} />
      </GlassOrb>
      <span className="new-sound-title">
        {asset.title}
        <small>{soundLength(asset.durationSeconds)}</small>
      </span>
      <GlassWantButtons variant="sound" label={asset.title} value={choice} onChange={onChoice} />
    </div>
  );
}

function SoundFilterSheet({
  filters,
  genres,
  artists,
  onApply,
  onClose,
}: {
  filters: SoundFilters;
  genres: string[];
  artists: { name: string; packs: unknown[] }[];
  onApply(filters: SoundFilters): void;
  onClose(): void;
}) {
  const [draft, setDraft] = useState(filters);
  const toggle = (list: string[], value: string) =>
    list.includes(value) ? list.filter((item) => item !== value) : [...list, value];
  return createPortal(
    <>
      <div className="new-sound-scrim" aria-hidden="true" onClick={onClose} />
      <GlassSheet
        className="new-sound-sheet"
        placement="bottom"
        role="dialog"
        aria-modal="true"
        aria-label="Sort and filter"
        onKeyDown={(event) => {
          if (event.key === 'Escape') onClose();
        }}
      >
        <span className="new-sound-grab" aria-hidden="true" />
        <div className="new-sound-sheet-head">
          <h3>Sort and filter</h3>
          <GlassOrb className="new-sound-close" size="sm" aria-label="Close" onClick={onClose} autoFocus>
            <CatalogueIcon name="close" size={20} />
          </GlassOrb>
        </div>
        <div className="new-sound-field">
          <span>Sort</span>
          <GlassSegmented
            label="Sort"
            value={draft.sort}
            options={SORTS}
            onValueChange={(sort) => setDraft({ ...draft, sort: sort as SoundSort })}
          />
        </div>
        <div className="new-sound-field">
          <span>Type</span>
          <GlassSegmented
            label="Type"
            value={draft.type}
            options={TYPES}
            onValueChange={(type) => setDraft({ ...draft, type: type as SoundType, genres: [] })}
          />
        </div>
        {genres.length > 0 && draft.type === filters.type && (
          <div className="new-sound-field">
            <span>Genre</span>
            <div className="new-sound-genres" role="group" aria-label="Genre">
              {genres.map((value) => (
                <GlassButton
                  key={value}
                  className="new-sound-drop"
                  aria-pressed={draft.genres.includes(value)}
                  onClick={() => setDraft({ ...draft, genres: toggle(draft.genres, value) })}
                >
                  {genreLabel(value)}
                </GlassButton>
              ))}
            </div>
          </div>
        )}
        {artists.length > 0 && (
          <div className="new-sound-field">
            <span>Artist</span>
            <div className="new-sound-artists" role="group" aria-label="Artist">
              {artists.map((item) => (
                <GlassCheckbox
                  className="new-sound-check"
                  checked={draft.artists.includes(item.name)}
                  onChange={() => setDraft({ ...draft, artists: toggle(draft.artists, item.name) })}
                  key={item.name}
                  label={
                    <>
                      <span className="new-sound-check-name">{item.name}</span>
                      <span className="new-sound-count">{item.packs.length}</span>
                    </>
                  }
                />
              ))}
            </div>
          </div>
        )}
        <div className="new-sound-sheet-foot">
          <GlassButton onClick={() => setDraft(defaultSoundFilters)}>Reset</GlassButton>
          <GlassButton className="new-sound-apply" aria-label="Apply" onClick={() => onApply(draft)}>
            <CatalogueIcon name="check" size={24} />
          </GlassButton>
        </div>
      </GlassSheet>
    </>,
    document.body,
  );
}
