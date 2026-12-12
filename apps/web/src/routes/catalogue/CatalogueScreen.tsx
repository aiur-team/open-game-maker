import { keepPreviousData, useInfiniteQuery, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router';
import { PACK_USE_TAGS } from '@ogm/contracts/browser';
import { ApiError } from '../../lib/api/client';
import {
  AssetTile,
  AudioAssetTile,
  CatalogueChip,
  CatalogueIcon,
  CatalogueSearch,
  GlassButton,
  GlassOrb,
} from '../../components/glass';
import { AudioPacks } from './AudioPacks';
import {
  catalogueMediaUrl,
  cataloguePage,
  cataloguePacks,
  catalogueWaveform,
  previewUrl,
  type Asset,
  type Query,
} from './api';
import {
  drillParams,
  filterKeys,
  kindTitle,
  legacyGroup,
  readFilters,
  resolveBrowse,
  scopeQuery,
  styleCards,
  styleLabel,
  typeTitle,
  type FilterKey,
  type Group,
  type Scope,
} from './browse';
import { assetLicence } from './licence';
import './catalogue-screen.css';

export { assetLicence } from './licence';

/** Where the catalogue was opened from, carried through every step so close returns there. */
type NavState = { from?: string; up?: boolean } | null;

/** Facet counts for a query; one asset is enough, the counts cover every match. */
function useFacets(query: Query, keepWhileLoading = false) {
  return useQuery({
    queryKey: ['catalogue-facets', query],
    queryFn: ({ signal }) => cataloguePage(query, null, signal, 1),
    staleTime: 60_000,
    retry: false,
    // Filter choices stay in place while their counts refresh, so a tap never moves the chips under a finger.
    placeholderData: keepWhileLoading ? keepPreviousData : undefined,
  });
}

export function CatalogueScreen() {
  const navigate = useNavigate();
  const location = useLocation();
  const state = location.state as NavState;
  const from = state?.from;
  const [params, setParams] = useSearchParams();
  const rigId = params.get('rig');
  // Older links name a kind; open the group that holds it.
  const legacy = !params.get('at') ? legacyGroup(params.get('kind')) : undefined;
  useEffect(() => {
    if (!legacy) return;
    const next = new URLSearchParams(params);
    const pack = next.get('pack');
    next.delete('kind');
    next.delete('pack');
    next.set('at', legacy);
    // An audio link's pack was the pack shown open: list every sound of that kind with it expanded.
    if (legacy === 'music' || legacy === 'sfx') next.set('sub', 'all');
    if (pack && (legacy === 'music' || legacy === 'sfx' || legacy === 'voice')) next.set('open', pack);
    setParams(next, { replace: true, state });
  }, [legacy, params, setParams, state]);
  const packs = useQuery({ queryKey: ['catalogue-packs'], queryFn: ({ signal }) => cataloguePacks(signal) });
  const packNames = new Map((packs.data?.packs ?? []).map((pack) => [pack.id, pack.title]));
  const packTitle = (id: string) => packNames.get(id) ?? id;
  const { scope, view, trail, title } = resolveBrowse(params, { pack: packTitle });
  const filters = readFilters(params);
  const [search, setSearch] = useState(() => params.get('q') ?? '');
  const q = params.get('q') ?? '';
  useEffect(() => {
    if (q === search.trim()) return;
    const timer = window.setTimeout(() => {
      setParams(
        (current) => {
          const next = new URLSearchParams(current);
          if (search.trim()) next.set('q', search.trim());
          else next.delete('q');
          return next;
        },
        { replace: true, state },
      );
    }, 250);
    return () => window.clearTimeout(timer);
  }, [search, q, setParams, state]);
  const go = (next: URLSearchParams) => navigate({ search: `?${next}` }, { state: { from, up: true } });
  const parent = trail[trail.length - 1];
  const up = () => {
    if (state?.up) navigate(-1);
    else if (parent) {
      if (rigId) parent.params.set('rig', rigId);
      navigate({ search: `?${parent.params}` }, { replace: true, state: { from } });
    }
  };
  const setFilter = (key: FilterKey, values: string[]) =>
    setParams(
      (current) => {
        const next = new URLSearchParams(current);
        next.delete(filterKeys[key]);
        for (const value of values) next.append(filterKeys[key], value);
        return next;
      },
      { replace: true, state },
    );
  const detailSearch = rigId ? `?rig=${encodeURIComponent(rigId)}` : '';
  // A chosen use tag (Tabletop assets) spans styles and packs, so it lists assets at any level, as words do.
  const showAssets = view.level === 'assets' || ((!!q || !!filters.tag?.length) && view.level !== 'audio');
  const [filtersOpen, setFiltersOpen] = useState(false);
  const chosenFilters = Object.values(filters).reduce((sum, values) => sum + values.length, 0);
  return (
    <section className="catalogue-screen">
      <header className={`catalogue-header${showAssets ? ' has-filter' : ''}`}>
        {parent && (
          <GlassOrb aria-label="Back" className="catalogue-round" onClick={up}>
            <CatalogueIcon name="back" size={20} />
          </GlassOrb>
        )}
        <div className="catalogue-heading">
          {trail.length > 0 && (
            <nav aria-label="Catalogue path" className="catalogue-trail">
              {trail.map((crumb) => (
                <Link
                  key={crumb.title}
                  to={{ search: `?${crumb.params}${rigId ? `&rig=${encodeURIComponent(rigId)}` : ''}` }}
                  state={{ from }}
                  replace
                >
                  {crumb.title}
                </Link>
              ))}
            </nav>
          )}
          <h1>{title}</h1>
        </div>
        <CatalogueSearch value={search} onChange={setSearch} />
        {showAssets && (
          <GlassOrb
            className="catalogue-filter-toggle"
            tone={filtersOpen ? 'info' : 'glass'}
            aria-label="Filters"
            aria-expanded={filtersOpen}
            badge={chosenFilters > 0 ? chosenFilters : undefined}
            onClick={() => setFiltersOpen((open) => !open)}
          >
            <CatalogueIcon name="filter" />
          </GlassOrb>
        )}
        <GlassOrb
          aria-label="Close catalogue"
          className="catalogue-round catalogue-close"
          onClick={() => navigate(from ?? '/all')}
        >
          <CatalogueIcon name="close" size={20} />
        </GlassOrb>
      </header>
      {showAssets ? (
        <AssetResults
          scope={scope}
          filters={filters}
          q={q}
          setFilter={setFilter}
          filtersOpen={filtersOpen}
          packTitle={packTitle}
          onOpen={(asset) =>
            navigate(`/all/catalogue/asset/${encodeURIComponent(asset.id)}${detailSearch}`, {
              state: { from, catalogue: true },
            })
          }
        />
      ) : view.level === 'audio' ? (
        <AudioLevel
          query={scopeQuery(scope, filters, q)}
          expanded={params.get('open')}
          onToggle={(id) =>
            setParams(
              (current) => {
                const next = new URLSearchParams(current);
                if (next.get('open') === id) next.delete('open');
                else next.set('open', id);
                return next;
              },
              { replace: true, state },
            )
          }
          packTitle={packTitle}
          detailSearch={detailSearch}
        />
      ) : (
        <div className="catalogue-body">
          <div className="catalogue-cards">
            {view.level === 'groups' &&
              view.groups.map((group) => (
                <GroupCard key={group.id} group={group} onOpen={() => go(drillParams(params, 'at', group.id))} />
              ))}
            {(view.level === 'styles' || view.level === 'packs' || view.level === 'types') && (
              <FacetCards
                level={view.level}
                scope={scope}
                packTitle={packTitle}
                kind={scope.kind?.[0] ?? 'sprite'}
                onOpen={(value) =>
                  go(
                    drillParams(
                      params,
                      view.level === 'styles' ? 'style' : view.level === 'types' ? 'sub' : 'pack',
                      value,
                    ),
                  )
                }
              />
            )}
          </div>
        </div>
      )}
    </section>
  );
}

function Card({ icon, title, count, onOpen }: { icon: string; title: string; count?: number; onOpen(): void }) {
  return (
    <GlassButton shape="card" className="catalogue-card" onClick={onOpen}>
      <span className="catalogue-card-icon">
        <CatalogueIcon name={icon} size={28} />
      </span>
      <span className="catalogue-card-title">{title}</span>
      {count !== undefined && <span className="catalogue-card-count">{count.toLocaleString()}</span>}
    </GlassButton>
  );
}

function GroupCard({ group, onOpen }: { group: Group; onOpen(): void }) {
  const facets = useFacets(scopeQuery(group.scope, {}, ''));
  const count = facets.data && Object.values(facets.data.facets.pack ?? {}).reduce((sum, value) => sum + value, 0);
  if (count === 0) return null;
  return <Card icon={group.icon} title={group.title} count={count} onOpen={onOpen} />;
}

function FacetCards({
  level,
  scope,
  packTitle,
  kind,
  onOpen,
}: {
  level: 'styles' | 'packs' | 'types';
  scope: Scope;
  packTitle(id: string): string;
  kind: string;
  onOpen(value: string): void;
}) {
  const facets = useFacets(scopeQuery(scope, {}, ''));
  if (facets.isPending) return <p role="status">Loading assets…</p>;
  if (facets.isError)
    return (
      <div role="alert">
        <p>Could not load the catalogue.</p>
        <GlassButton size="sm" onClick={() => void facets.refetch()}>
          Retry
        </GlassButton>
      </div>
    );
  const facet = (name: string) => Object.entries(facets.data.facets[name] ?? {}).filter(([, count]) => count > 0);
  if (level === 'styles')
    return styleCards(facets.data.facets.style).map((card) => (
      <Card key={card.id} icon={kind} title={card.title} count={card.count} onOpen={() => onOpen(card.id)} />
    ));
  if (level === 'types') {
    const total = facet('pack').reduce((sum, [, count]) => sum + count, 0);
    return [
      <Card key="all" icon={kind} title="All" count={total} onOpen={() => onOpen('all')} />,
      ...facet('type')
        .sort((a, b) => b[1] - a[1])
        .map(([type, count]) => (
          <Card key={type} icon={kind} title={typeTitle(type)} count={count} onOpen={() => onOpen(type)} />
        )),
    ];
  }
  return facet('pack')
    .map(([id, count]) => ({ id, count, title: packTitle(id) }))
    .sort((a, b) => a.title.localeCompare(b.title))
    .map((pack) => (
      <Card key={pack.id} icon="pack" title={pack.title} count={pack.count} onOpen={() => onOpen(pack.id)} />
    ));
}

function AudioLevel({
  query,
  expanded,
  onToggle,
  packTitle,
  detailSearch,
}: {
  query: Query;
  expanded: string | null;
  onToggle(id: string): void;
  packTitle(id: string): string;
  detailSearch: string;
}) {
  const facets = useFacets(query);
  const packs = Object.entries(facets.data?.facets.pack ?? {})
    .filter(([, count]) => count > 0)
    .map(([id, count]) => ({ id, title: packTitle(id), count }))
    .sort((a, b) => a.title.localeCompare(b.title));
  const kind = Array.isArray(query.kind) ? (query.kind[0] ?? 'sfx') : (query.kind ?? 'sfx');
  return (
    <div className="catalogue-body">
      <div className="catalogue-results" aria-busy={facets.isFetching}>
        {facets.isPending && <p role="status">Loading assets…</p>}
        {facets.isError && (
          <div role="alert">
            <p>Could not load the catalogue.</p>
            <GlassButton size="sm" onClick={() => void facets.refetch()}>
              Retry
            </GlassButton>
          </div>
        )}
        {facets.isSuccess && packs.length === 0 && <p>No assets found.</p>}
        <AudioPacks
          query={query}
          icon={kind}
          packs={packs}
          expanded={expanded}
          onToggle={onToggle}
          detailSearch={detailSearch}
        />
      </div>
    </div>
  );
}

const filterOrder: FilterKey[] = ['tag', 'kind', 'style', 'pack', 'type'];
const filterTitles: Record<FilterKey, string> = {
  kind: 'Kind',
  style: 'Style',
  pack: 'Pack',
  type: 'Type',
  tag: 'Tags',
};
const tagLabels = new Map<string, string>(PACK_USE_TAGS.map(({ id, label }) => [id, label]));

/** One filter's choices: only values that still match under the other filters, plus any already chosen. */
function FilterGroup({
  name,
  scope,
  filters,
  q,
  setFilter,
  packTitle,
}: {
  name: FilterKey;
  scope: Scope;
  filters: Scope;
  q: string;
  setFilter(key: FilterKey, values: string[]): void;
  packTitle(id: string): string;
}) {
  const facets = useFacets(scopeQuery(scope, filters, q, name), true);
  const chosen = filters[name] ?? [];
  const label = (value: string) =>
    name === 'kind'
      ? kindTitle(value)
      : name === 'style'
        ? styleLabel(value)
        : name === 'pack'
          ? packTitle(value)
          : name === 'tag'
            ? (tagLabels.get(value) ?? value)
            : typeTitle(value);
  const values = Object.entries(facets.data?.facets[name] ?? {})
    .filter(([value, count]) => count > 0 && (!scope[name] || scope[name]!.includes(value)))
    .sort((a, b) => b[1] - a[1])
    .map(([value]) => value);
  for (const value of chosen) if (!values.includes(value)) values.push(value);
  // A use tag is a single on/off chip; the other filters need two values to offer a choice.
  if (values.length < (name === 'tag' ? 1 : 2) && !chosen.length) return null;
  return (
    <div className="catalogue-filter" role="group" aria-label={filterTitles[name]}>
      <span>{filterTitles[name]}</span>
      <div>
        {values.map((value) => (
          <CatalogueChip
            key={value}
            selected={chosen.includes(value)}
            onClick={() =>
              setFilter(name, chosen.includes(value) ? chosen.filter((item) => item !== value) : [...chosen, value])
            }
          >
            {name === 'kind' && <CatalogueIcon name={value} />}
            {label(value)}
          </CatalogueChip>
        ))}
      </div>
    </div>
  );
}

function AssetResults({
  scope,
  filters,
  q,
  setFilter,
  filtersOpen,
  packTitle,
  onOpen,
}: {
  scope: Scope;
  filters: Scope;
  q: string;
  setFilter(key: FilterKey, values: string[]): void;
  filtersOpen: boolean;
  packTitle(id: string): string;
  onOpen(asset: Asset): void;
}) {
  const queryClient = useQueryClient();
  const audioPlayer = useAudioTilePlayer();
  const query = scopeQuery(scope, filters, q);
  const cursorRecovery = useRef(false);
  const sentinel = useRef<HTMLDivElement>(null);
  const result = useInfiniteQuery({
    queryKey: ['catalogue', query],
    queryFn: ({ pageParam, signal }) => cataloguePage(query, pageParam, signal),
    initialPageParam: null as string | null,
    getNextPageParam: (page) => page.nextCursor ?? undefined,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    retry: false,
  });
  const queryKey = JSON.stringify(query);
  useEffect(() => {
    cursorRecovery.current = false;
  }, [queryKey]);
  const resetCatalogue = async () => {
    await queryClient.resetQueries({ queryKey: ['catalogue', query], exact: true });
  };
  useEffect(() => {
    if (
      result.isFetchNextPageError &&
      result.error instanceof ApiError &&
      result.error.status === 409 &&
      !cursorRecovery.current
    ) {
      cursorRecovery.current = true;
      void queryClient.resetQueries({ queryKey: ['catalogue', JSON.parse(queryKey) as Query], exact: true });
    }
  }, [result.isFetchNextPageError, result.error, queryClient, queryKey]);
  const fetchNextPage = result.fetchNextPage;
  const canFetch = result.hasNextPage && !result.isFetching && !result.isFetchNextPageError;
  useEffect(() => {
    const element = sentinel.current;
    if (!element || !canFetch || typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) void fetchNextPage({ cancelRefetch: false });
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, [canFetch, fetchNextPage]);
  // Inside one pack its own collection card only repeats the level the user is on.
  const inPack = !!scope.pack;
  const assets = useMemo(
    () =>
      (result.data?.pages.flatMap((page) => page.assets) ?? []).filter(
        (asset) => !inPack || asset.cardType !== 'collection',
      ),
    [result.data, inPack],
  );
  useEffect(() => {
    if (audioPlayer.current && !assets.some((asset) => asset.id === audioPlayer.current)) audioPlayer.stop();
  }, [assets, audioPlayer]);
  const groups: Asset[][] = [];
  for (const asset of assets) {
    const last = groups[groups.length - 1];
    if (last && last[0]?.pack.id === asset.pack.id) last.push(asset);
    else groups.push([asset]);
  }
  // A dimension the browse path already fixes to one value offers nothing to choose.
  // Inside one pack a use tag keeps all of it or none, so it offers nothing either.
  const dims = filterOrder.filter(
    (key) => (!scope[key] || scope[key]!.length > 1) && !(key === 'tag' && scope.pack?.length === 1),
  );
  return (
    <div className="catalogue-body has-filters">
      <aside className="catalogue-filters" data-open={filtersOpen}>
        {dims.map((key) => (
          <FilterGroup
            key={key}
            name={key}
            scope={scope}
            filters={filters}
            q={q}
            setFilter={setFilter}
            packTitle={packTitle}
          />
        ))}
      </aside>
      <div className="catalogue-results" aria-busy={result.isFetching}>
        {result.isPending && <p role="status">Loading assets…</p>}
        {result.isError && !result.isFetchNextPageError && (
          <div role="alert">
            <p>Could not load the catalogue.</p>
            <GlassButton size="sm" onClick={() => void resetCatalogue()}>
              Retry
            </GlassButton>
          </div>
        )}
        {result.isSuccess && assets.length === 0 && <p>No assets found.</p>}
        <div className="catalogue-grid">
          {groups.map((group) => (
            <div className="catalogue-pack-group" role="group" aria-label={group[0]!.pack.title} key={group[0]!.id}>
              {group.map((asset) => (
                <AssetResultTile key={asset.id} asset={asset} player={audioPlayer} onOpen={() => onOpen(asset)} />
              ))}
            </div>
          ))}
        </div>
        {result.isFetchNextPageError && (
          <GlassButton
            size="sm"
            onClick={() => {
              if (result.error instanceof ApiError && result.error.status === 409) void resetCatalogue();
              else void fetchNextPage({ cancelRefetch: false });
            }}
          >
            Retry
          </GlassButton>
        )}
        <div ref={sentinel} />
      </div>
    </div>
  );
}

type AudioTilePlayer = ReturnType<typeof useAudioTilePlayer>;

/** One audio element keeps previews mutually exclusive, and only loads media after Play. */
function useAudioTilePlayer() {
  const audio = useRef<HTMLAudioElement | null>(null);
  const current = useRef<string | null>(null);
  const attempt = useRef(0);
  const [playing, setPlaying] = useState<string | null>(null);
  const [progress, setProgress] = useState(0);
  useEffect(
    () => () => {
      attempt.current++;
      audio.current?.pause();
    },
    [],
  );
  return {
    playing,
    current: current.current,
    progress,
    stop() {
      attempt.current++;
      audio.current?.pause();
      current.current = null;
      setPlaying(null);
      setProgress(0);
    },
    toggle(id: string, url: string) {
      audio.current ??= new Audio();
      const element = audio.current;
      if (current.current === id && !element.paused) {
        attempt.current++;
        element.pause();
        setPlaying(null);
        return;
      }
      if (current.current !== id) {
        element.pause();
        element.src = url;
        current.current = id;
        setProgress(0);
      }
      const active = ++attempt.current;
      element.ontimeupdate = () => {
        if (attempt.current === active)
          setProgress(
            Number.isFinite(element.duration) && element.duration > 0 ? element.currentTime / element.duration : 0,
          );
      };
      element.onended = () => {
        if (attempt.current !== active) return;
        setPlaying(null);
        setProgress(1);
      };
      element.onerror = () => {
        if (attempt.current === active) setPlaying(null);
      };
      setPlaying(id);
      void element.play().catch(() => {
        if (attempt.current === active) setPlaying(null);
      });
    },
  };
}

function AssetResultTile({ asset, player, onOpen }: { asset: Asset; player: AudioTilePlayer; onOpen(): void }) {
  const isAudio = asset.kind === 'music' || asset.kind === 'sfx' || asset.kind === 'voice';
  const waveform = useQuery({
    queryKey: ['catalogue-waveform', asset.id, asset.waveform?.url],
    queryFn: ({ signal }) => catalogueWaveform(asset.waveform!.url, signal),
    enabled: isAudio && !!asset.waveform?.source && !!asset.waveform.url && !asset.waveform.peaks,
    retry: false,
    staleTime: Infinity,
    refetchInterval: (query) => (query.state.data?.pending ? (query.state.data.retryAfterMs ?? 3000) : false),
  });
  const common = {
    title: asset.title,
    pack: asset.pack.title,
    image: previewUrl(asset),
    kind: asset.kind,
    licence: assetLicence(asset),
    usedInCount: new Set(asset.usedIn.map((entry) => entry.game)).size,
    onClick: onOpen,
  };
  if (!isAudio) return <AssetTile {...common} />;
  const url = catalogueMediaUrl(asset.waveform?.source);
  return (
    <AudioAssetTile
      {...common}
      peaks={asset.waveform?.peaks ?? waveform.data?.peaks ?? []}
      playing={player.playing === asset.id}
      progress={player.current === asset.id ? player.progress : 0}
      onPlay={url ? () => player.toggle(asset.id, url) : undefined}
    />
  );
}
