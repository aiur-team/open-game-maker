import { useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate, useOutletContext, useParams } from 'react-router';
import { normalizeAssetScope, resolveAssetScope, type AssetScope } from '@ogm/contracts/browser';

import {
  CatalogueChip,
  CatalogueIcon,
  CatalogueSearch,
  GlassButton,
  GlassMenuItem,
  GlassOrb,
  GlassPane,
} from '../../../components/glass';
import { getGame } from '../../../features/editor/api';
import { api, ApiError } from '../../../lib/api/client';
import { useSession } from '../../../lib/api/session';
import { previewUrl } from '../../catalogue/api';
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

const stateWords = { in: 'included', out: 'excluded' } as const;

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

/** Keep candidates in catalogue order, regardless of the current scope or pack search. */
function groupPreviews(packs: PackOption[]) {
  const artists = new Map<string, string[]>();
  const styles = new Map<string, string[]>();
  const add = (groups: Map<string, string[]>, id: string, image: string) => {
    const images = groups.get(id);
    if (images) images.push(image);
    else groups.set(id, [image]);
  };
  for (const pack of packs) {
    const image = pack.previews && previewUrl({ previews: pack.previews });
    if (!image) continue;
    if (pack.artist) add(artists, pack.artist, image);
    for (const style of pack.styles) add(styles, style, image);
  }
  return { artists, styles };
}

export function AssetScopeScreen() {
  const { gameId = '' } = useParams();
  const navigate = useNavigate();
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
    queryFn: () => api<ScopeView>(path),
    enabled: !readOnly,
  });
  const identity = JSON.stringify([gameId, userId]);
  const [draft, setDraft] = useState<{ identity: string; scope: AssetScope }>();
  const [query, setQuery] = useState('');
  useEffect(() => {
    if (view.data) setDraft({ identity, scope: view.data.scope });
  }, [identity, view.data]);
  const scope = draft?.identity === identity ? draft.scope : view.data?.scope;
  const packs = useMemo(() => view.data?.packs ?? [], [view.data]);
  const previews = useMemo(() => groupPreviews(packs), [packs]);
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
  const dirty =
    !!scope &&
    !!view.data &&
    JSON.stringify(normalizeAssetScope(scope)) !== JSON.stringify(normalizeAssetScope(view.data.scope));
  const save = useMutation({
    mutationFn: () => api<{ scope: AssetScope }>(path, { method: 'PUT', json: { scope: normalizeAssetScope(scope!) } }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['asset-scope', gameId] });
    },
  });
  const words = query.trim().toLowerCase();
  const shown = packs
    .filter((pack) => !words || `${pack.title} ${pack.id}`.toLowerCase().includes(words))
    .sort((a, b) => Number(inScope.has(b.id)) - Number(inScope.has(a.id)));
  const toggle = (key: Key, id: string) => scope && setDraft({ identity, scope: cycle(scope, key, id) });
  const noAccess =
    (!accessUnavailable && readOnly) ||
    (view.error instanceof ApiError && (view.error.status === 403 || view.error.status === 404));
  return (
    <section className="cat allowlist-screen scope-screen">
      <div className="glows" aria-hidden="true">
        <i />
        <i />
        <i />
        <i />
      </div>
      <header className="allowlist-head">
        <GlassOrb aria-label="Back" onClick={() => navigate(noAccess ? gamePath : `${gamePath}/assets`)}>
          <CatalogueIcon size={20} name="back" />
        </GlassOrb>
        <h1>{game.data?.title ?? ''}</h1>
        <GlassOrb
          tone="go"
          aria-label="Save asset scope"
          disabled={noAccess || accessUnavailable || !dirty || save.isPending}
          onClick={() => save.mutate()}
        >
          <CatalogueIcon size={20} name="check" />
        </GlassOrb>
      </header>
      {!noAccess && !accessUnavailable && scope && view.data && (
        <div className="scope-body">
          {view.isError && <p role="alert">Couldn’t refresh the asset scope. Try again later.</p>}
          {game.isError && <p role="alert">Couldn’t load the game title.</p>}
          {save.isError && <p role="alert">Couldn’t save the asset scope. Try again.</p>}
          {(['artists', 'styles'] as const).map((key) => (
            <section key={key} aria-labelledby={`scope-${key}`}>
              <h2 id={`scope-${key}`}>{key === 'artists' ? 'Artists' : 'Styles'}</h2>
              <ul className="scope-packs scope-options">
                {view.data[key].map((option) => (
                  <li key={option.id}>
                    <GlassPane className="scope-card">
                      <ScopeCardRow
                        label={option.label}
                        count={option.packs}
                        unit="pack"
                        images={previews[key].get(option.id)}
                        state={stateOf(scope, key, option.id)}
                        onClick={() => toggle(key, option.id)}
                      />
                    </GlassPane>
                  </li>
                ))}
              </ul>
            </section>
          ))}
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
