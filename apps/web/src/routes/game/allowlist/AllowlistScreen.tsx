import { useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useLocation, useNavigate, useOutletContext, useParams, useSearchParams } from 'react-router';

import { useGameMenu } from '../../../app/GameMenu';
import { AssetBrowser } from '../../../components/asset-browser/AssetBrowser';
import {
  CatalogueChip,
  CatalogueIcon,
  CatalogueSearch,
  GlassButton,
  GlassDialog,
  GlassOrb,
  GlassRow,
  GlassSelect,
  UsedInBadge,
} from '../../../components/glass';
import { editorAssetDraftKey, stageChatAssets } from '../../../features/build-chat/asset-draft';
import { useDock } from '../../../features/build-chat/dock';
import { mayChat } from '../../../features/build-chat/game-conversation-flag';
import { getGame } from '../../../features/editor/api';
import { editorAssetReturnUrl } from '../../../features/editor/asset-picker-navigation';
import { api } from '../../../lib/api/client';
import { useSession } from '../../../lib/api/session';
import type { Asset } from '../../catalogue/api';
import { useCatalog } from '../../new/catalog';
import './allowlist.css';

export function AllowlistScreen() {
  const { gameId = '' } = useParams();
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const { search, state } = useLocation();
  const outlet = useOutletContext<{ readOnly?: boolean; jobBranch?: string } | null>();
  const session = useSession().data;
  const { setOpen } = useGameMenu();
  const gamePath = `/g/${encodeURIComponent(gameId)}`;
  const game = useQuery({
    queryKey: ['game', gameId, session?.user.id, session?.session?.id],
    queryFn: () => getGame(gameId),
  });
  const [detail, setDetail] = useState<Asset>();
  const branchId = params.get('v')?.trim() || 'main';
  const chatBranch = outlet?.jobBranch ?? branchId;
  const adding = params.get('add') === '1';
  const returnKey = params.get('returnTo');
  const returnToEditor = adding ? editorAssetReturnUrl(gameId, returnKey, params) : undefined;
  const activePicker = useRef({ gameId, returnKey, returnToEditor });
  activePicker.current = { gameId, returnKey, returnToEditor };
  const requestedKind = params.get('kind');
  const editorKind =
    returnToEditor && (requestedKind === 'animation' || requestedKind === 'music' || requestedKind === 'sfx')
      ? requestedKind
      : undefined;
  const editorRig = editorKind ? (params.get('rigId') ?? undefined) : undefined;
  const [pickedKind, setPickedKind] = useState<'animation' | 'model'>();
  const [query, setQuery] = useState('');
  const [styleOnly, setStyleOnly] = useState(true);
  const library = useQuery({
    queryKey: ['editor-library', gameId, session?.user.id],
    queryFn: () => api<{ set?: string }>(`/games/${encodeURIComponent(gameId)}/editor/library`),
    enabled: !!editorKind,
  });
  const catalogue = useCatalog();
  const gameStyle = catalogue.data?.find((family) => family.sets.some(({ id }) => id === library.data?.set))?.id;
  const rigPicker = editorKind === 'animation' && !!editorRig;
  const kinds = rigPicker
    ? pickedKind
      ? [pickedKind]
      : ['animation', 'model']
    : editorKind
      ? [editorKind]
      : undefined;
  const readOnly = Boolean(outlet?.readOnly || game.data?.canEdit === false);
  const places = detail?.usedIn.filter((place) => place.game === game.data?.slug) ?? [];
  const from = (state as { from?: string } | null)?.from;
  const back = () => {
    if (adding) navigate(returnToEditor ?? `${gamePath}/assets`);
    // The settings grid this page was opened from opens again.
    else if (from) navigate(from, { state: { restoreCog: gameId } });
    else navigate(gamePath);
  };

  return (
    <section className="cat allowlist-screen">
      <div className="glows" aria-hidden="true">
        <i />
        <i />
        <i />
        <i />
      </div>
      <header className="allowlist-head">
        <GlassOrb aria-label={adding ? 'Close' : 'Back'} onClick={back}>
          <CatalogueIcon size={20} name="back" />
        </GlassOrb>
        <h1>{returnToEditor ? `Add to ${game.data?.title ?? 'game'}` : 'Allowed assets'}</h1>
        {!returnToEditor && (
          <>
            <GlassOrb aria-label="Asset scope" onClick={() => navigate(`${gamePath}/assets/scope${search}`, { state })}>
              <CatalogueIcon size={20} name="layers" />
            </GlassOrb>
            <GlassOrb aria-label="Menu" onClick={() => setOpen(true)}>
              <CatalogueIcon size={20} name="menu" />
            </GlassOrb>
          </>
        )}
      </header>
      {editorKind && (
        <div className="allowlist-filters">
          <CatalogueSearch value={query} onChange={setQuery} />
          <div className="allowlist-chips">
            <CatalogueChip
              selected={styleOnly && !!gameStyle}
              disabled={!gameStyle}
              onClick={() => setStyleOnly(!styleOnly)}
            >
              <CatalogueIcon size={16} name="check" />
              {game.data?.title} style
            </CatalogueChip>
            <GlassSelect
              aria-label="Type"
              value={rigPicker ? (pickedKind ?? 'animation') : editorKind}
              onChange={(event) => setPickedKind(event.target.value === 'model' ? 'model' : 'animation')}
            >
              {rigPicker && <option value="model">Models</option>}
              <option value={editorKind}>
                {editorKind === 'music' ? 'Music' : editorKind === 'sfx' ? 'SFX' : 'Animations'}
              </option>
            </GlassSelect>
          </div>
        </div>
      )}
      <div className="allowlist-browser">
        {game.isPending || (!!editorKind && (library.isPending || catalogue.isPending)) ? (
          <p role="status">Loading assets…</p>
        ) : game.isError ? (
          <p role="alert">
            Couldn’t load assets. <GlassButton onClick={() => void game.refetch()}>Retry</GlassButton>
          </p>
        ) : (
          <AssetBrowser
            key={`${gameId}/${returnKey ?? ''}/${adding}`}
            surface={returnToEditor ? 'picks' : 'allowlist'}
            game={{ id: gameId, name: game.data.title, image: game.data.coverUrl }}
            use="in-game"
            initialScope={adding ? 'all' : 'allowed'}
            query={query}
            kinds={kinds}
            editorKind={editorKind}
            editorRig={editorRig}
            editorStyle={styleOnly ? gameStyle : undefined}
            onApproved={
              returnToEditor
                ? () => {
                    const active = activePicker.current;
                    if (active.gameId === gameId && active.returnKey === returnKey && active.returnToEditor)
                      navigate(active.returnToEditor);
                  }
                : undefined
            }
            readOnly={readOnly}
            onOpenAsset={setDetail}
            onAttach={
              readOnly || returnToEditor || chatBranch !== 'main' || !mayChat(game.data, session?.user.id)
                ? undefined
                : (items) => {
                    stageChatAssets(editorAssetDraftKey(gameId, chatBranch), items);
                    useDock.getState().startEdit({ gameId, branchId: chatBranch, title: game.data.title });
                    const search = new URLSearchParams({ mode: 'edit' });
                    if (branchId !== 'main') search.set('v', branchId);
                    navigate(`${gamePath}?${search}`);
                  }
            }
          />
        )}
      </div>
      {detail && (
        <GlassDialog title={detail.title} onClose={() => setDetail(undefined)}>
          <UsedInBadge count={places.length} unit="place" />
          {places.map((place, index) => (
            <GlassRow key={`${place.file}:${place.line}:${index}`}>{place.file}</GlassRow>
          ))}
          <GlassButton onClick={() => setDetail(undefined)}>Close</GlassButton>
        </GlassDialog>
      )}
    </section>
  );
}
