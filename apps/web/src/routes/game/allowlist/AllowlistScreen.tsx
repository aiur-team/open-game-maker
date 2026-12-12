import { useEffect, useMemo, useRef, useState } from 'react';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate, useParams, useSearchParams } from 'react-router';

import {
  AssetTile,
  CatalogueChip,
  CatalogueIcon,
  CatalogueSearch,
  GlassButton,
  GlassOrb,
  GlassPane,
  GlassRow,
  GlassSelect,
  UsedInBadge,
} from '../../../components/glass';
import { useGameMenu } from '../../../app/GameMenu';
import { getGame } from '../../../features/editor/api';
import { editorAssetReturnUrl } from '../../../features/editor/asset-picker-navigation';
import { editorAssetCompatible } from '../../../features/editor/editor-asset-compatibility';
import { api, ApiError } from '../../../lib/api/client';
import { useSession } from '../../../lib/api/session';
import { assetLicence } from '../../catalogue/CatalogueScreen';
import { previewUrl, type Asset } from '../../catalogue/api';
import './allowlist.css';

type CatalogueAsset = Pick<Asset, 'id' | 'title' | 'kind' | 'pack' | 'license' | 'rights' | 'previews'> & {
  style?: string | null;
  cardType?: 'collection';
  usedIn: { game: string; file: string; line: number }[];
};
const kinds = [
  ['sprite', 'Sprites'],
  ['model', 'Models'],
  ['animation', 'Animations'],
  ['map', 'Maps'],
  ['effect', 'Effects'],
  ['music', 'Music'],
  ['sfx', 'SFX'],
  ['voice', 'Voices'],
  ['ui-kit', 'UI'],
] as const;
type Entry = { id: string; asset: CatalogueAsset | null };
type AllowlistResult = {
  assets: Entry[];
  used?: CatalogueAsset[];
  gameSlug?: string;
  packRules?: { packs: { id: string }[]; excluded: string[] };
};
type CatalogResult = {
  assets: CatalogueAsset[];
  nextCursor: string | null;
  facets: { license: Record<string, number> };
  editorFilterApplied?: boolean;
};

async function catalogue(
  query: string,
  kind: string,
  style: string | undefined,
  license: string,
  cursor?: string,
  pack?: string,
  signal?: AbortSignal,
  includeRigModels = false,
  editorKind?: 'animation' | 'music' | 'sfx',
  editorRig?: string,
): Promise<CatalogResult> {
  const params = new URLSearchParams({ q: query, kind, limit: '100', view: 'tile' });
  if (includeRigModels) params.append('kind', 'model');
  if (editorKind) params.set('editorKind', editorKind);
  if (editorRig) params.set('editorRig', editorRig);
  if (style) {
    params.set('style', style);
    if (style !== 'any') params.append('style', 'any');
  }
  if (license) params.set('license', license);
  if (cursor) params.set('cursor', cursor);
  if (pack) {
    params.set('pack', pack);
    params.set('use', 'in-game');
  }
  const response = await fetch(`/api/catalog/assets?${params}`, { credentials: 'include', signal });
  if (!response.ok) throw new ApiError(response.status, 'catalogue unavailable');
  const page = (await response.json()) as CatalogResult;
  if (editorKind && page.editorFilterApplied !== true) throw new Error('editor catalogue filter unavailable');
  return page;
}

export function AllowlistScreen() {
  const { gameId = '' } = useParams();
  const [params] = useSearchParams();
  const adding = params.get('add') === '1';
  const navigate = useNavigate();
  const userId = useSession().data?.user.id;
  const { setOpen } = useGameMenu();
  const queryClient = useQueryClient();
  const path = `/games/${encodeURIComponent(gameId)}/assets/allowlist`;
  const gamePath = `/g/${encodeURIComponent(gameId)}`;
  const returnToEditor = editorAssetReturnUrl(gameId, params.get('returnTo'), params);
  const requestedKind = params.get('kind');
  const editorKind =
    returnToEditor && (requestedKind === 'animation' || requestedKind === 'music' || requestedKind === 'sfx')
      ? requestedKind
      : undefined;
  const editorRig = editorKind ? (params.get('rigId') ?? undefined) : undefined;
  const [kind, setKind] = useState(() => {
    const requested = params.get('kind');
    return kinds.some(([id]) => id === requested) ? requested! : 'sprite';
  });
  const [query, setQuery] = useState('');
  const [styleOnly, setStyleOnly] = useState(true);
  const [license, setLicense] = useState('');
  const [selected, setSelected] = useState<string[]>([]);
  const [detail, setDetail] = useState<string>();
  const tiles = useRef<HTMLDivElement>(null);
  const cursorRecovery = useRef(false);
  const atlasCursorRecovery = useRef<string | null>(null);
  const returnKey = params.get('returnTo');
  const activePicker = useRef({ adding, gameId, returnKey, returnToEditor });
  activePicker.current = { adding, gameId, returnKey, returnToEditor };
  useEffect(() => {
    if (!adding) setSelected([]);
  }, [adding]);
  const game = useQuery({ queryKey: ['allowlist-game', gameId, userId], queryFn: () => getGame(gameId) });
  const list = useQuery({ queryKey: ['allowlist', gameId, userId], queryFn: () => api<AllowlistResult>(path) });
  const library = useQuery({
    queryKey: ['editor-library', gameId, userId],
    queryFn: () => api<{ set?: string }>(`/games/${encodeURIComponent(gameId)}/editor/library`),
    enabled: adding,
  });
  const families = useQuery({
    queryKey: ['catalogue-style-families'],
    queryFn: async () => {
      const response = await fetch('/api/catalog/style-families', { credentials: 'include' });
      if (!response.ok) throw new Error('styles unavailable');
      return response.json() as Promise<{ id: string; sets: { id: string }[] }[]>;
    },
    enabled: adding,
  });
  const gameStyle = families.data?.find((family) => family.sets.some((set) => set.id === library.data?.set))?.id;
  const includeRigModels = editorKind === 'animation' && kind === 'animation' && !!editorRig;
  const searchKey = useMemo(
    () => [
      'catalogue-allow',
      query,
      kind,
      styleOnly ? gameStyle : undefined,
      license,
      includeRigModels,
      editorKind,
      editorRig,
    ],
    [query, kind, styleOnly, gameStyle, license, includeRigModels, editorKind, editorRig],
  );
  useEffect(() => {
    cursorRecovery.current = false;
  }, [searchKey]);
  const search = useInfiniteQuery({
    queryKey: searchKey,
    queryFn: ({ pageParam, signal }) =>
      catalogue(
        query,
        kind,
        styleOnly ? gameStyle : undefined,
        license,
        pageParam,
        undefined,
        signal,
        includeRigModels,
        editorKind,
        editorRig,
      ),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => last.nextCursor ?? undefined,
    enabled: adding && !game.isPending && !library.isPending && !families.isPending,
  });
  const atlasAdmitted = list.data?.packRules?.packs.some(({ id }) => id === 'angais-pixel-art-atlas') ?? false;
  const atlasKey = useMemo(() => ['allowlist-atlas', gameId, userId, kind], [gameId, userId, kind]);
  useEffect(() => {
    atlasCursorRecovery.current = null;
  }, [atlasKey]);
  const atlas = useInfiniteQuery({
    queryKey: atlasKey,
    queryFn: ({ pageParam, signal }) =>
      catalogue('', 'sprite', undefined, '', pageParam, 'angais-pixel-art-atlas', signal),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => last.nextCursor ?? undefined,
    enabled: !adding && atlasAdmitted && kind === 'sprite' && !game.isPending,
  });
  useEffect(() => {
    if (
      atlas.isFetchNextPageError &&
      atlas.error instanceof ApiError &&
      atlas.error.status === 409 &&
      atlasCursorRecovery.current === null
    ) {
      atlasCursorRecovery.current = atlas.data?.pages.at(-1)?.nextCursor ?? '';
      void queryClient.resetQueries({ queryKey: atlasKey, exact: true });
    }
  }, [atlas.isFetchNextPageError, atlas.error, atlas.data, queryClient, atlasKey]);
  useEffect(() => {
    if (
      atlasCursorRecovery.current !== null &&
      atlas.isSuccess &&
      !atlas.isFetching &&
      !atlas.isFetchNextPageError &&
      atlas.data.pages.length === 1 &&
      atlas.data.pages[0]?.nextCursor !== atlasCursorRecovery.current
    )
      atlasCursorRecovery.current = null;
  }, [atlas.isSuccess, atlas.isFetching, atlas.isFetchNextPageError, atlas.data]);
  useEffect(() => {
    const element = tiles.current;
    if (
      !adding &&
      element &&
      element.clientHeight > 0 &&
      element.scrollHeight <= element.clientHeight &&
      atlas.hasNextPage &&
      !atlas.isFetching &&
      !atlas.isFetchNextPageError
    )
      void atlas.fetchNextPage();
  }, [adding, atlas.data, atlas.hasNextPage, atlas.isFetching, atlas.isFetchNextPageError, atlas.fetchNextPage]);
  useEffect(() => {
    const element = tiles.current;
    if (
      adding &&
      element &&
      search.hasNextPage &&
      !search.isFetching &&
      !search.isFetchNextPageError &&
      element.scrollHeight <= element.clientHeight
    ) {
      void search.fetchNextPage();
    }
  }, [adding, search.data, search.hasNextPage, search.isFetching, search.isFetchNextPageError, search.fetchNextPage]);
  useEffect(() => {
    if (
      search.isFetchNextPageError &&
      search.error instanceof ApiError &&
      search.error.status === 409 &&
      !cursorRecovery.current
    ) {
      cursorRecovery.current = true;
      void queryClient.resetQueries({ queryKey: searchKey, exact: true });
    }
  }, [search.isFetchNextPageError, search.error, queryClient, searchKey]);
  const save = useMutation({
    mutationFn: () => api(path, { method: 'POST', json: { ids: selected } }),
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['allowlist', gameId] }),
        queryClient.invalidateQueries({ queryKey: ['editor-picker-allowlist', gameId] }),
      ]);
    },
  });
  const entries = list.data?.assets ?? [];
  const allowed = new Set(entries.map((entry) => entry.id));
  const excluded = new Set(list.data?.packRules?.excluded ?? []);
  const isAllowed = (asset: CatalogueAsset) =>
    !excluded.has(asset.id) && (allowed.has(asset.id) || (atlasAdmitted && asset.pack.id === 'angais-pixel-art-atlas'));
  const atlasAssets =
    (!adding && atlasAdmitted && kind === 'sprite'
      ? atlas.data?.pages.flatMap((page) =>
          page.assets
            .filter((asset) => asset.cardType !== 'collection' && !excluded.has(asset.id))
            .map((asset) => ({ ...asset, usedIn: asset.usedIn.filter((place) => place.game === list.data?.gameSlug) })),
        )
      : undefined) ?? [];
  const assets = adding
    ? (search.data?.pages.flatMap((page) =>
        page.assets.filter(
          (asset) =>
            asset.cardType !== 'collection' && (!editorKind || editorAssetCompatible(asset, editorKind, editorRig)),
        ),
      ) ?? [])
    : [
        ...new Map(
          [
            ...[...entries.flatMap((entry) => (entry.asset ? [entry.asset] : [])), ...(list.data?.used ?? [])].filter(
              (asset) =>
                !excluded.has(asset.id) &&
                (asset.kind === kind || (kind === 'sprite' && (asset.kind === 'sheet' || asset.kind === 'tile'))),
            ),
            ...atlasAssets,
          ].map((asset) => [asset.id, asset]),
        ).values(),
      ];
  const chosen = assets.find((asset) => asset.id === detail) ?? (!adding ? assets[0] : undefined);
  const title = game.data?.title ?? '';
  return (
    <section className="cat allowlist-screen">
      <div className="glows" aria-hidden="true">
        <i />
        <i />
        <i />
        <i />
      </div>
      <header className="allowlist-head">
        <GlassOrb
          aria-label={adding ? 'Close' : 'Back'}
          disabled={adding && save.isPending}
          onClick={() => navigate(adding ? (returnToEditor ?? `${gamePath}/assets`) : gamePath)}
        >
          <CatalogueIcon size={20} name="back" />
        </GlassOrb>
        <h1>{adding ? `Add to ${title}` : title}</h1>
        {!adding && (
          <GlassOrb aria-label="Asset scope" onClick={() => navigate(`${gamePath}/assets/scope`)}>
            <CatalogueIcon size={20} name="layers" />
          </GlassOrb>
        )}
        {!adding && (
          <GlassOrb aria-label="Menu" onClick={() => setOpen(true)}>
            <CatalogueIcon size={20} name="menu" />
          </GlassOrb>
        )}
      </header>
      {adding ? (
        <div className="allowlist-filters">
          <CatalogueSearch value={query} onChange={setQuery} />
          <div className="allowlist-chips">
            <CatalogueChip
              selected={styleOnly && !!gameStyle}
              disabled={!gameStyle}
              onClick={() => setStyleOnly(!styleOnly)}
            >
              <CatalogueIcon size={16} name="check" />
              {title} style
            </CatalogueChip>
            <GlassSelect aria-label="Type" value={kind} onChange={(event) => setKind(event.target.value)}>
              {kinds
                .filter(
                  ([id]) =>
                    !editorKind || id === editorKind || (editorKind === 'animation' && !!editorRig && id === 'model'),
                )
                .map(([id, label]) => (
                  <option key={id} value={id}>
                    {label}
                  </option>
                ))}
            </GlassSelect>
            <GlassSelect aria-label="Licence" value={license} onChange={(event) => setLicense(event.target.value)}>
              <option value="">Licence</option>
              {Object.keys(search.data?.pages[0]?.facets.license ?? {}).map((item) => (
                <option key={item} value={item}>
                  {item}
                </option>
              ))}
            </GlassSelect>
          </div>
        </div>
      ) : (
        <div className="allowlist-tabs">
          <div className="allowlist-kind-tabs" aria-label="Type">
            {kinds.map(([value, label]) => (
              <CatalogueChip key={value} selected={kind === value} onClick={() => setKind(value)}>
                <CatalogueIcon name={value} />
                {label}
              </CatalogueChip>
            ))}
          </div>
        </div>
      )}
      <div
        ref={tiles}
        className={`tiles allowlist-tiles${adding ? ' is-adding' : ''}`}
        onScroll={(event) => {
          const el = event.currentTarget;
          if (
            adding &&
            search.hasNextPage &&
            !search.isFetchingNextPage &&
            el.scrollTop + el.clientHeight >= el.scrollHeight - 160
          )
            void search.fetchNextPage();
          if (
            !adding &&
            atlas.hasNextPage &&
            !atlas.isFetchingNextPage &&
            el.scrollTop + el.clientHeight >= el.scrollHeight - 160
          )
            void atlas.fetchNextPage();
        }}
      >
        {assets.map((asset) => (
          <AssetTile
            key={asset.id}
            title={asset.title}
            pack={asset.pack.title}
            kind={asset.kind}
            image={previewUrl(asset)}
            licence={assetLicence(asset)}
            usedInCount={adding ? new Set(asset.usedIn.map((place) => place.game)).size : asset.usedIn.length}
            usedInUnit={adding ? 'game' : 'place'}
            selected={adding ? selected.includes(asset.id) : chosen?.id === asset.id}
            disabled={
              adding && (save.isPending || isAllowed(asset) || (selected.length >= 100 && !selected.includes(asset.id)))
            }
            selectionMarker={
              adding ? (isAllowed(asset) ? 'allowed' : selected.includes(asset.id) ? 'selected' : 'empty') : undefined
            }
            onClick={() =>
              adding
                ? setSelected((items) =>
                    items.includes(asset.id) ? items.filter((id) => id !== asset.id) : [...items, asset.id],
                  )
                : setDetail(asset.id)
            }
          />
        ))}
      </div>
      {!adding && chosen && (
        <GlassPane role="region" strong className="allowlist-detail" aria-label={`${chosen.title} is used in`}>
          <h2>{chosen.title}</h2>
          <UsedInBadge count={chosen.usedIn.length} unit="place" />
          {chosen.usedIn.map((place, index) => (
            <GlassRow key={`${place.file}:${place.line}:${index}`}>{place.file}</GlassRow>
          ))}
        </GlassPane>
      )}
      {adding ? (
        <GlassButton
          tone="go"
          size="lg"
          className="allowlist-add-selected"
          aria-label={`Add ${selected.length} to ${title}`}
          disabled={!selected.length || save.isPending}
          onClick={() =>
            save.mutate(undefined, {
              onSuccess: () => {
                if (
                  activePicker.current.adding &&
                  activePicker.current.gameId === gameId &&
                  activePicker.current.returnKey === returnKey
                ) {
                  setSelected([]);
                  navigate(activePicker.current.returnToEditor ?? `${gamePath}/assets`);
                }
              },
            })
          }
        >
          <CatalogueIcon size={22} name="plus" />
          {selected.length}
        </GlassButton>
      ) : (
        <GlassOrb
          tone="go"
          size="lg"
          className="allowlist-add"
          aria-label="Add from the catalogue"
          onClick={() => navigate(`${gamePath}/assets?add=1`)}
        >
          <CatalogueIcon size={26} name="plus" />
        </GlassOrb>
      )}
      {(list.isError || game.isError || search.isError || atlas.isError || save.isError) && (
        <p role="alert">Couldn’t load assets. Try again.</p>
      )}
    </section>
  );
}
