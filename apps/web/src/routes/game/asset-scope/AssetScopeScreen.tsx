import { useMemo, useState, useSyncExternalStore } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useLocation, useNavigate, useOutletContext, useParams } from 'react-router';
import { normalizeAssetScope, resolveAssetScope, type AssetScope } from '@ogm/contracts/browser';

import {
  CatalogueChip,
  CatalogueIcon,
  CatalogueSearch,
  CatalogueScopeTile,
  GlassButton,
  GlassMenuItem,
  GlassOrb,
  GlassPane,
  GlassSegmented,
} from '../../../components/glass';
import { getGame } from '../../../features/editor/api';
import { api, ApiError } from '../../../lib/api/client';
import { useSession } from '../../../lib/api/session';
import { previewUrl } from '../../catalogue/api';
import type { AssetBrowserImage } from '../../../components/glass/asset-browser/types';
import '../allowlist/allowlist.css';
import './asset-scope.css';

type Option = { id: string; label: string; packs: number; assets: number };
type PackOption = {
  id: string;
  title: string;
  artist: string | null;
  styles: string[];
  subpacks: { id: string; label: string; assets: number }[];
  assets: number;
  previews: Partial<Record<'thumb' | 'specimen' | 'diorama' | 'sheet', string>> | null;
};
type ScopeView = { scope: AssetScope; artists: Option[]; styles: Option[]; packs: PackOption[] };
type Key = keyof AssetScope['include'];
type State = 'in' | 'out' | undefined;
type ScopeTab = Exclude<Key, 'subpacks'>;

const wideToolbarQuery = '(min-width: 760px)';
const readWideToolbar = () => window.matchMedia?.(wideToolbarQuery).matches ?? false;
function watchWideToolbar(onChange: () => void) {
  const media = window.matchMedia?.(wideToolbarQuery);
  media?.addEventListener?.('change', onChange);
  return () => media?.removeEventListener?.('change', onChange);
}

const stateOf = (scope: AssetScope, key: Key, id: string): State =>
  scope.include[key].includes(id) ? 'in' : scope.exclude[key].includes(id) ? 'out' : undefined;

/** Tap cycles a choice: not chosen, included, excluded. */
function cycle(scope: AssetScope, key: Key, id: string): AssetScope {
  const state = stateOf(scope, key, id);
  const drop = (ids: string[]) => ids.filter((item) => item !== id);
  return {
    version: 1,
    include: { ...scope.include, [key]: state === undefined ? [...scope.include[key], id] : drop(scope.include[key]) },
    exclude: { ...scope.exclude, [key]: state === 'in' ? [...scope.exclude[key], id] : drop(scope.exclude[key]) },
  };
}

const sameScope = (a: AssetScope, b: AssetScope) =>
  JSON.stringify(normalizeAssetScope(a)) === JSON.stringify(normalizeAssetScope(b));

const stateWords = { in: 'included', out: 'excluded' } as const;
const tabs: { value: ScopeTab; label: string }[] = [
  { value: 'artists', label: 'Artists' },
  { value: 'styles', label: 'Styles' },
  { value: 'packs', label: 'Packs' },
];

// The R10 artboards supply provisional display names. Saved scope always uses the catalogue IDs.
const scopeNames = {
  artists: new Map([
    ['kenney', 'Kenney'],
    ['kaykit', 'KayKit'],
    ['smallscaleint', 'SmallScaleInt'],
    ['quaternius', 'Quaternius'],
    ['leartes', 'Leartes'],
    ['hivemind', 'Hivemind'],
    ['chierit', 'Chierit'],
    ['abstraction', 'Abstraction'],
  ]),
  styles: new Map([
    ['kenney-lowpoly-3d', 'Low-poly 3D'],
    ['kaykit-lowpoly', 'Chunky low-poly'],
    ['ssi-hd-iso', 'HD pixel, isometric'],
    ['kenney-tiny-pixel', 'Tiny pixel'],
    ['kenney-toon', 'Toon 3D'],
    ['leartes-real', 'Realistic medieval'],
    ['chierit-bosses', 'Pixel bosses'],
    ['hivemind-fx', 'Spell effects'],
  ]),
};

function scopeOptions(key: 'artists' | 'styles', options: Option[]) {
  const ordered = new Map(options.map((option) => [option.id, option]));
  return [...scopeNames[key].keys(), ...options.map(({ id }) => id).filter((id) => !scopeNames[key].has(id))].flatMap(
    (id) => ordered.get(id) ?? [],
  );
}

function SubpackChip({
  label,
  count,
  state,
  onClick,
}: {
  label: string;
  count: number;
  state: State;
  onClick(): void;
}) {
  return (
    <CatalogueChip
      selected={state === 'in'}
      className={state === 'out' ? 'is-excluded' : undefined}
      aria-label={`${label}, ${count} asset${count === 1 ? '' : 's'}${state ? `, ${stateWords[state]}` : ''}`}
      onClick={onClick}
    >
      {state && <CatalogueIcon size={16} name={state === 'in' ? 'check' : 'close'} />}
      {label}
      <span className="scope-count">{count}</span>
    </CatalogueChip>
  );
}

function ScopeCardRow({
  label,
  count,
  unit,
  images,
  state,
  inScope,
  onClick,
}: {
  label: string;
  count: number;
  unit: 'pack' | 'asset';
  images?: string[];
  state: State;
  inScope?: boolean;
  onClick(): void;
}) {
  const [failedImages, setFailedImages] = useState<ReadonlySet<string>>();
  const image = images?.find((candidate) => !failedImages?.has(candidate));
  return (
    <GlassMenuItem
      className="scope-pack-row"
      aria-pressed={state === 'in'}
      aria-label={`${label}, ${count} ${unit}${count === 1 ? '' : 's'}${inScope ? ', in scope' : ''}${state ? `, ${stateWords[state]}` : ''}`}
      onClick={onClick}
    >
      {image ? (
        <img
          key={image}
          src={image}
          alt=""
          loading="lazy"
          onError={() => setFailedImages((failed) => new Set(failed).add(image))}
        />
      ) : (
        <CatalogueIcon size={28} name="pack" />
      )}
      <span className="scope-pack-title">{label}</span>
      <span className="scope-count">{count}</span>
      {state && <CatalogueIcon size={18} name={state === 'in' ? 'check' : 'close'} />}
    </GlassMenuItem>
  );
}

type ScopeArtwork = { images: AssetBrowserImage[]; artists: Set<string> };

/** Keep previews independent of the current scope and only sample packs that own the option. */
function groupPreviews(packs: PackOption[]) {
  const artists = new Map<string, ScopeArtwork>();
  const styles = new Map<string, ScopeArtwork>();
  const add = (groups: Map<string, ScopeArtwork>, id: string, pack: PackOption, image?: AssetBrowserImage) => {
    const group: ScopeArtwork = groups.get(id) ?? { images: [], artists: new Set<string>() };
    if (image && !group.images.some(({ src }) => src === image.src)) group.images.push(image);
    if (pack.artist) group.artists.add(pack.artist);
    groups.set(id, group);
  };
  for (const pack of packs) {
    const source = pack.previews && previewUrl({ previews: pack.previews });
    const mode =
      !pack.previews?.thumb && pack.previews?.specimen
        ? 'contain'
        : !pack.previews?.thumb && !pack.previews?.diorama && pack.previews?.sheet
          ? 'pixel'
          : 'cover';
    const image = source ? ({ src: source, mode } as const) : undefined;
    if (pack.artist) add(artists, pack.artist, pack, image);
    for (const style of pack.styles) add(styles, style, pack, image);
  }
  return { artists, styles };
}

export function AssetScopeScreen() {
  const { gameId = '' } = useParams();
  const navigate = useNavigate();
  const { search, state } = useLocation();
  const access = useOutletContext<
    { readOnly?: boolean; accessUnavailable?: boolean; retryAccess?: () => unknown } | undefined
  >();
  const readOnly = access?.readOnly === true;
  const accessUnavailable = access?.accessUnavailable === true;
  const userId = useSession().data?.user.id;
  const queryClient = useQueryClient();
  const path = `/games/${encodeURIComponent(gameId)}/assets/scope`;
  const gamePath = `/g/${encodeURIComponent(gameId)}`;
  const game = useQuery({ queryKey: ['allowlist-game', gameId, userId], queryFn: () => getGame(gameId) });
  const view = useQuery({
    queryKey: ['asset-scope', gameId, userId],
    queryFn: ({ signal }) => api<ScopeView>(path, { signal }),
    enabled: !readOnly,
  });
  const identity = JSON.stringify([gameId, userId]);
  const [draft, setDraft] = useState<{ identity: string; scope: AssetScope }>();
  const [query, setQuery] = useState('');
  const [tab, setTab] = useState<ScopeTab>('artists');
  const wideToolbar = useSyncExternalStore(watchWideToolbar, readWideToolbar, () => false);
  const scope = draft?.identity === identity ? draft.scope : view.data?.scope;
  const packs = useMemo(() => view.data?.packs ?? [], [view.data]);
  const previews = useMemo(() => groupPreviews(packs), [packs]);
  const artistLabels = new Map(view.data?.artists.map(({ id, label }) => [id, scopeNames.artists.get(id) ?? label]));
  const resolved = useMemo(
    () =>
      scope
        ? resolveAssetScope(
            scope,
            packs.map(({ id, artist, styles, subpacks }) => ({
              id,
              artist,
              styles,
              subpacks: subpacks.map((item) => item.id),
            })),
          )
        : undefined,
    [scope, packs],
  );
  const inScope = new Set(resolved?.packs ?? []);
  const dirty = !!scope && !!view.data && !sameScope(scope, view.data.scope);
  const save = useMutation({
    mutationFn: (submitted: { path: string; identity: string; queryKey: readonly unknown[]; scope: AssetScope }) =>
      api<{ scope: AssetScope }>(submitted.path, { method: 'PUT', json: { scope: submitted.scope } }),
    onSuccess: async ({ scope: confirmed }, submitted) => {
      await queryClient.cancelQueries({ queryKey: submitted.queryKey, exact: true });
      queryClient.setQueryData<ScopeView>(submitted.queryKey, (current) => current && { ...current, scope: confirmed });
      setDraft((current) =>
        current?.identity === submitted.identity && sameScope(current.scope, submitted.scope) ? undefined : current,
      );
      await queryClient.invalidateQueries({ queryKey: submitted.queryKey, exact: true });
    },
  });
  const words = query.trim().toLowerCase();
  const shown = packs
    .filter((pack) => !words || `${pack.title} ${pack.id}`.toLowerCase().includes(words))
    .sort((a, b) => Number(inScope.has(b.id)) - Number(inScope.has(a.id)));
  const toggle = (key: Key, id: string) => {
    const saved = view.data?.scope;
    if (!saved) return;
    const pending = save.isPending && save.variables?.identity === identity;
    setDraft((current) => {
      const next = cycle(current?.identity === identity ? current.scope : saved, key, id);
      return !pending && sameScope(next, saved) ? undefined : { identity, scope: next };
    });
  };
  const noAccess =
    (!accessUnavailable && readOnly) ||
    (view.error instanceof ApiError && (view.error.status === 403 || view.error.status === 404));
  const ready = !noAccess && !accessUnavailable && scope && view.data;
  const sectionSwitch = ready && (
    <div className="scope-tabs">
      <GlassSegmented
        label="Scope by"
        value={tab}
        options={tabs}
        variant="catalogue"
        onValueChange={(value) => setTab(value as ScopeTab)}
      />
    </div>
  );
  return (
    <section className="cat allowlist-screen scope-screen">
      <div className="glows" aria-hidden="true">
        <i />
        <i />
        <i />
        <i />
      </div>
      <header className="scope-toolbar">
        <GlassOrb
          className="scope-back"
          aria-label="Back"
          onClick={() => (noAccess ? navigate(gamePath) : navigate(`${gamePath}/assets${search}`, { state }))}
        >
          <CatalogueIcon size={20} name="back" />
        </GlassOrb>
        <h1>{game.data?.title ?? ''}</h1>
        {wideToolbar && sectionSwitch}
        <GlassOrb
          className="scope-save"
          tone="info"
          aria-label="Save asset scope"
          disabled={noAccess || accessUnavailable || !dirty || save.isPending}
          onClick={() =>
            scope &&
            save.mutate({
              path,
              identity,
              queryKey: ['asset-scope', gameId, userId],
              scope: normalizeAssetScope(scope),
            })
          }
        >
          <CatalogueIcon size={20} name="check" />
        </GlassOrb>
        {!wideToolbar && sectionSwitch}
      </header>
      {ready && scope && (
        <div className="scope-body" key={tab}>
          {view.isError && <p role="alert">Couldn’t refresh the asset scope. Try again later.</p>}
          {game.isError && <p role="alert">Couldn’t load the game title.</p>}
          {save.isError && <p role="alert">Couldn’t save the asset scope. Try again.</p>}
          {tab !== 'packs' ? (
            <section aria-label={tab === 'artists' ? 'Artists' : 'Styles'}>
              <ul className="scope-choice-grid">
                {scopeOptions(tab, ready[tab]).map((option) => {
                  const artwork = previews[tab].get(option.id);
                  const artist = artwork?.artists.size === 1 ? artwork.artists.values().next().value : undefined;
                  const count = `${option.packs} pack${option.packs === 1 ? '' : 's'}`;
                  const state = stateOf(scope, tab, option.id);
                  return (
                    <li key={option.id}>
                      <CatalogueScopeTile
                        title={scopeNames[tab].get(option.id) ?? option.label}
                        subtitle={tab === 'styles' && artist ? (artistLabels.get(artist) ?? count) : count}
                        description={count}
                        images={artwork?.images ?? []}
                        state={state ? stateWords[state] : undefined}
                        onClick={() => toggle(tab, option.id)}
                      />
                    </li>
                  );
                })}
              </ul>
            </section>
          ) : (
            <section aria-labelledby="scope-packs">
              <h2 id="scope-packs">
                Packs <span className="scope-count">{inScope.size}</span>
              </h2>
              <CatalogueSearch value={query} onChange={setQuery} searchLabel="Search packs" />
              <ul className="scope-packs">
                {shown.map((pack) => {
                  const included = inScope.has(pack.id);
                  const image = pack.previews && previewUrl({ previews: pack.previews });
                  return (
                    <li key={pack.id}>
                      <GlassPane className={`scope-card scope-pack${included ? ' is-in' : ''}`}>
                        <ScopeCardRow
                          label={pack.title}
                          count={pack.assets}
                          unit="asset"
                          images={image ? [image] : undefined}
                          state={stateOf(scope, 'packs', pack.id)}
                          inScope={included}
                          onClick={() => toggle('packs', pack.id)}
                        />
                        {pack.subpacks.length > 0 && (
                          <div className="scope-chips">
                            {pack.subpacks.map((subpack) => (
                              <SubpackChip
                                key={subpack.id}
                                label={subpack.label}
                                count={subpack.assets}
                                state={stateOf(scope, 'subpacks', subpack.id)}
                                onClick={() => toggle('subpacks', subpack.id)}
                              />
                            ))}
                          </div>
                        )}
                      </GlassPane>
                    </li>
                  );
                })}
              </ul>
            </section>
          )}
        </div>
      )}
      {(noAccess || accessUnavailable || (view.isError && !view.data)) && (
        <div className="scope-body">
          {noAccess ? (
            <p role="alert">You do not have access to this asset scope.</p>
          ) : (
            <p role="alert">
              Couldn’t load the asset scope.{' '}
              <GlassButton
                size="sm"
                onClick={() => {
                  if (accessUnavailable) void access?.retryAccess?.();
                  else void Promise.all([view.refetch(), game.refetch()]);
                }}
              >
                Try again
              </GlassButton>
            </p>
          )}
        </div>
      )}
    </section>
  );
}
