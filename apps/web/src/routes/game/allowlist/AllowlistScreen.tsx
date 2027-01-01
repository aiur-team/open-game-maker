import { useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Outlet, useLocation, useMatch, useNavigate, useOutletContext, useParams, useSearchParams } from 'react-router';

import { AssetBrowser } from '../../../components/asset-browser/AssetBrowser';
import { CatalogueIcon, GlassButton, GlassOrb, GlassPinnedNav } from '../../../components/glass';
import { editorAssetDraftKey, stageChatAssets } from '../../../features/build-chat/asset-draft';
import { useDock } from '../../../features/build-chat/dock';
import { mayChat } from '../../../features/build-chat/game-conversation-flag';
import { GlowBackdrop } from '../../../features/commands-inbox/GlowBackdrop';
import { getGame } from '../../../features/editor/api';
import { useSession } from '../../../lib/api/session';
import { CatalogueDetailScreen } from '../../catalogue-detail/CatalogueDetailScreen';
import './allowlist.css';

export function AllowlistScreen() {
  const { gameId = '' } = useParams();
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const { search, state } = useLocation();
  const outlet = useOutletContext<{ readOnly?: boolean; jobBranch?: string } | null>();
  const session = useSession().data;
  const gamePath = `/g/${encodeURIComponent(gameId)}`;
  const game = useQuery({
    queryKey: ['game', gameId, session?.user.id, session?.session?.id],
    queryFn: () => getGame(gameId),
  });
  const [detail, setDetail] = useState<string>();
  const branchId = params.get('v')?.trim() || 'main';
  const chatBranch = outlet?.jobBranch ?? branchId;
  const browser = useRef<HTMLDivElement>(null);
  const readOnly = Boolean(outlet?.readOnly || game.data?.canEdit === false);
  const from = (state as { from?: string } | null)?.from;
  const scoping = useMatch('/g/:gameId/assets/scope') !== null;
  // The sheet's address also answers a visitor, who may not open this page: the sheet says so, over an empty page.
  const visitor = scoping && outlet?.readOnly === true;
  const back = () => {
    // Under the open sheet, Back closes the sheet.
    if (scoping && !visitor) navigate(`${gamePath}/assets${search}`, { state: state as unknown, replace: true });
    // The settings grid this page was opened from opens again.
    else if (from) navigate(from, { state: { restoreCog: gameId } });
    else navigate(gamePath + search);
  };

  return (
    <section className="cat allowlist-screen">
      <GlowBackdrop presentation="canvas" />
      <GlassPinnedNav className="allowlist-head">
        <GlassOrb aria-label="Back" onClick={back}>
          <CatalogueIcon name="back" size={20} asDrawn />
        </GlassOrb>
        <h1>Allowed assets</h1>
        <GlassOrb aria-label="Asset scope" onClick={() => navigate(`${gamePath}/assets/scope${search}`, { state })}>
          <CatalogueIcon size={20} name="layers" />
        </GlassOrb>
      </GlassPinnedNav>
      <div ref={browser} className="allowlist-browser">
        {visitor ? null : game.isPending ? (
          <p role="status">Loading assets…</p>
        ) : game.isError ? (
          <p role="alert">
            Couldn’t load assets. <GlassButton onClick={() => void game.refetch()}>Retry</GlassButton>
          </p>
        ) : (
          <AssetBrowser
            key={gameId}
            surface="allowlist"
            game={{ id: gameId, name: game.data.title, image: game.data.coverUrl }}
            use="in-game"
            readOnly={readOnly}
            onOpenAsset={(asset) => {
              for (const sound of browser.current?.querySelectorAll('audio') ?? []) sound.pause();
              setDetail(asset.id);
            }}
            onAttach={
              readOnly || chatBranch !== 'main' || !mayChat(game.data, session?.user.id)
                ? undefined
                : (items) => {
                    stageChatAssets(editorAssetDraftKey(gameId, chatBranch), items);
                    useDock.getState().startEdit({ gameId, branchId: chatBranch, title: game.data.title });
                    // The editor can wait behind this page, in a scene and a room that the address names.
                    const editor = new URLSearchParams(params);
                    editor.set('mode', 'edit');
                    navigate(`${gamePath}?${editor}`);
                  }
            }
          />
        )}
      </div>
      {detail && (
        <CatalogueDetailScreen
          assetIdOverride={detail}
          game={game.data?.slug ?? undefined}
          onBack={() => setDetail(undefined)}
          onSelectAsset={setDetail}
        />
      )}
      <Outlet context={outlet} />
    </section>
  );
}
