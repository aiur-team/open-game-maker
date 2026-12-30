import { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useLocation, useNavigate, useOutletContext, useParams } from 'react-router';
import { normalizeAssetScope, type AssetScope } from '@ogm/contracts/browser';

import {
  CatalogueIcon,
  CatalogueScopeTiles,
  GlassButton,
  GlassDialog,
  GlassOrb,
  GlassSegmented,
  type CatalogueScopeState,
} from '../../../components/glass';
import { api, ApiError } from '../../../lib/api/client';
import { useSession } from '../../../lib/api/session';
import { previewUrl } from '../../catalogue/api';
import type { AssetBrowserImage } from '../../../components/glass/asset-browser/types';
import './asset-scope.css';

type Option = { id: string; label: string; packs: number; assets: number };
type PackOption = {
  id: string;
  title: string;
  artist: string | null;
  styles: string[];
  subpacks: { id: string; label: string }[];
  previews: Partial<Record<'thumb' | 'specimen' | 'diorama' | 'sheet', string>> | null;
};
type ScopeView = { scope: AssetScope; artists: Option[]; styles: Option[]; packs: PackOption[] };
type Tab = 'artists' | 'styles';
type Key = keyof AssetScope['include'];

const stateOf = (scope: AssetScope, key: Key, id: string): CatalogueScopeState | undefined =>
  scope.include[key].includes(id) ? 'included' : scope.exclude[key].includes(id) ? 'excluded' : undefined;

/** Tap cycles a choice: not chosen, included, excluded. */
function cycle(scope: AssetScope, key: Key, id: string): AssetScope {
  const state = stateOf(scope, key, id);
  const drop = (ids: string[]) => ids.filter((item) => item !== id);
  return {
    version: 1,
    include: { ...scope.include, [key]: state === undefined ? [...scope.include[key], id] : drop(scope.include[key]) },
    exclude: { ...scope.exclude, [key]: state === 'included' ? [...scope.exclude[key], id] : drop(scope.exclude[key]) },
  };
}

const sameScope = (a: AssetScope, b: AssetScope) =>
  JSON.stringify(normalizeAssetScope(a)) === JSON.stringify(normalizeAssetScope(b));

const tabs: { value: Tab; label: string }[] = [
  { value: 'artists', label: 'Artists' },
  { value: 'styles', label: 'Styles' },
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

function scopeOptions(key: Tab, options: Option[]) {
  const ordered = new Map(options.map((option) => [option.id, option]));
  return [...scopeNames[key].keys(), ...options.map(({ id }) => id).filter((id) => !scopeNames[key].has(id))].flatMap(
    (id) => ordered.get(id) ?? [],
  );
}

/** The packs and pack parts a saved rule names: an agent can set one, so it stays in sight and can be taken out. */
function packRules(saved: AssetScope, packs: PackOption[]) {
  return (['packs', 'subpacks'] as const).flatMap((key) =>
    [...saved.include[key], ...saved.exclude[key]].map((id) => {
      const pack = packs.find((option) => option.id === id.split('/')[0]);
      const part = pack?.subpacks.find((option) => option.id === id);
      return {
        key,
        id,
        artist: pack?.artist,
        title: part?.label ?? (key === 'packs' ? pack?.title : undefined) ?? id,
        pack,
      };
    }),
  );
}

type ScopeArtwork = { images: AssetBrowserImage[]; artists: Set<string> };

function packImage(pack: PackOption): AssetBrowserImage | undefined {
  const source = pack.previews && previewUrl({ previews: pack.previews });
  const mode =
    !pack.previews?.thumb && pack.previews?.specimen
      ? 'contain'
      : !pack.previews?.thumb && !pack.previews?.diorama && pack.previews?.sheet
        ? 'pixel'
        : 'cover';
  return source ? { src: source, mode } : undefined;
}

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
    const image = packImage(pack);
    if (pack.artist) add(artists, pack.artist, pack, image);
    for (const style of pack.styles) add(styles, style, pack, image);
  }
  return { artists, styles };
}

/** Which artists and styles a game draws from: a sheet over its Allowed assets, at an address of its own (#4815). */
export function AssetScopeSheet() {
  const { gameId = '' } = useParams();
  const navigate = useNavigate();
  const { search, state } = useLocation();
  const access = useOutletContext<
    { readOnly?: boolean; accessUnavailable?: boolean; retryAccess?: () => unknown } | null | undefined
  >();
  const readOnly = access?.readOnly === true;
  const accessUnavailable = access?.accessUnavailable === true;
  const userId = useSession().data?.user.id;
  const queryClient = useQueryClient();
  const path = `/games/${encodeURIComponent(gameId)}/assets/scope`;
  const queryKey = ['asset-scope', gameId, userId];
  const view = useQuery({
    queryKey,
    queryFn: ({ signal }) => api<ScopeView>(path, { signal }),
    enabled: !readOnly,
  });
  const [draft, setDraft] = useState<AssetScope>();
  const [tab, setTab] = useState<Tab>('artists');
  const packs = view.data?.packs;
  const previews = useMemo(() => groupPreviews(packs ?? []), [packs]);
  const artistLabels = new Map(view.data?.artists.map(({ id, label }) => [id, scopeNames.artists.get(id) ?? label]));
  const save = useMutation({
    mutationFn: (scope: AssetScope) => api<{ scope: AssetScope }>(path, { method: 'PUT', json: { scope } }),
    onSuccess: async ({ scope }) => {
      await queryClient.cancelQueries({ queryKey, exact: true });
      queryClient.setQueryData<ScopeView>(queryKey, (current) => current && { ...current, scope });
      void queryClient.invalidateQueries({ queryKey, exact: true });
    },
  });
  const noAccess =
    (!accessUnavailable && readOnly) ||
    (view.error instanceof ApiError && (view.error.status === 403 || view.error.status === 404));
  const close = () => {
    const game = `/g/${encodeURIComponent(gameId)}`;
    // The page behind is not for a visitor either.
    if (noAccess) navigate(game, { replace: true });
    else navigate(`${game}/assets${search}`, { state: state as unknown, replace: true });
  };
  const ready = noAccess || accessUnavailable ? undefined : view.data;
  const scope = draft ?? ready?.scope;
  const toggle = (key: Key, id: string) => {
    // What is being saved stays as it is until the answer: the sheet closes on it.
    if (scope && !save.isPending) setDraft(cycle(scope, key, id));
  };
  const tiles = () => {
    if (!ready || !scope) return [];
    const groups = scopeOptions(tab, ready[tab]).map(({ id, label, packs: amount }) => {
      const artwork = previews[tab].get(id);
      const artist = artwork?.artists.size === 1 ? artwork.artists.values().next().value : undefined;
      const count = `${amount} pack${amount === 1 ? '' : 's'}`;
      return {
        id: `${tab}:${id}`,
        artist: id,
        title: scopeNames[tab].get(id) ?? label,
        subtitle: tab === 'styles' && artist ? (artistLabels.get(artist) ?? count) : count,
        description: count,
        images: artwork?.images ?? [],
        state: stateOf(scope, tab, id),
      };
    });
    if (tab === 'styles') return groups;
    // From what is saved, not the draft: a rule just cleared keeps its tile until the sheet closes.
    const rules = packRules(ready.scope, ready.packs).map(({ key, id, artist, title, pack }) => {
      const image = pack && packImage(pack);
      const from = key === 'subpacks' ? (pack?.title ?? '') : ((artist && artistLabels.get(artist)) ?? '');
      return {
        id: `${key}:${id}`,
        artist,
        title,
        subtitle: from,
        description: from,
        images: image ? [image] : [],
        state: stateOf(scope, key, id),
      };
    });
    const placed = groups.flatMap((group) => [group, ...rules.filter(({ artist }) => artist === group.artist)]);
    return [...placed, ...rules.filter((rule) => !placed.includes(rule))];
  };
  const submit = () => {
    if (!ready || !scope || save.isPending) return;
    if (sameScope(scope, ready.scope)) close();
    else save.mutate(normalizeAssetScope(scope), { onSuccess: close });
  };
  return (
    <GlassDialog
      inline
      closeOnBackdrop
      placement="bottom"
      title="Allowed assets"
      className="scope-sheet"
      backdropClassName="ogm-scrim-behind"
      onClose={close}
      heading={(id) => (
        <div className="scope-bar">
          <h2 id={id}>Allowed assets</h2>
          <GlassSegmented
            label="Scope by"
            value={tab}
            options={tabs}
            variant="catalogue"
            onValueChange={(value) => setTab(value as Tab)}
          />
          <GlassOrb
            tone="info"
            glow={false}
            aria-label="Save"
            disabled={!ready}
            aria-disabled={save.isPending || undefined}
            onClick={submit}
          >
            <CatalogueIcon size={20} name="check" />
          </GlassOrb>
        </div>
      )}
    >
      <div className="scope-body" key={tab}>
        {ready && scope && (
          <>
            {view.isError && <p role="alert">Couldn’t refresh the asset scope. Try again later.</p>}
            {save.isError && <p role="alert">Couldn’t save the asset scope. Try again.</p>}
            <CatalogueScopeTiles
              tiles={tiles()}
              onToggle={(tile) => {
                const split = tile.indexOf(':');
                toggle(tile.slice(0, split) as Key, tile.slice(split + 1));
              }}
            />
          </>
        )}
        {noAccess && <p role="alert">You do not have access to this asset scope.</p>}
        {!noAccess && (accessUnavailable || (view.isError && !view.data)) && (
          <p role="alert">
            Couldn’t load the asset scope.{' '}
            <GlassButton size="sm" onClick={() => void (accessUnavailable ? access?.retryAccess?.() : view.refetch())}>
              Try again
            </GlassButton>
          </p>
        )}
      </div>
    </GlassDialog>
  );
}
