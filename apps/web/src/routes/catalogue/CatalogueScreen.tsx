import { useQuery } from '@tanstack/react-query';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate, useSearchParams } from 'react-router';

import { AssetBrowser } from '../../components/asset-browser/AssetBrowser';
import { CatalogueIcon, CatalogueSearch, GlassOrb, GlassPinnedNav } from '../../components/glass';
import {
  editorAssetDraftKey,
  executorAssetDraftKey,
  newGameAssetDraftKey,
  stageChatAssets,
} from '../../features/build-chat/asset-draft';
import { useDock } from '../../features/build-chat/dock';
import { mayChat } from '../../features/build-chat/game-conversation-flag';
import { GlowBackdrop } from '../../features/commands-inbox/GlowBackdrop';
import { getGame } from '../../features/editor/api';
import { openThread, useThreadAccess } from '../../features/executor-thread/thread';
import { useSession } from '../../lib/api/session';
import { jobBranchName, useBranches } from '../games/useBranches';
import './catalogue-screen.css';

export { assetLicence } from './licence';

const legacyLooks: Record<string, string> = {
  'low-poly': 'lowpoly',
  isometric: 'pixel',
  realistic: 'hd',
  cartoon: 'flat2d',
  'pixel-art': 'pixel',
};
const legacyAudio = new Set(['music', 'sfx', 'voice']);
const legacyKinds = new Set([
  'sprite',
  'tile',
  'sheet',
  'map',
  'model',
  'animation',
  'effect',
  'music',
  'sfx',
  'voice',
  'ui-kit',
  'font',
  'tool',
]);

const validNode = (id: string) => /^[a-z0-9][a-z0-9_-]{0,99}$/.test(id);

function browsePath(params: URLSearchParams): string[] {
  if (params.has('browse')) return params.getAll('browse').filter(validNode).slice(0, 4);
  const kind = params.get('kind') ?? params.get('at');
  const style = params.get('style');
  if (kind && legacyAudio.has(kind)) {
    const category = params.get('genre');
    const album = params.get('open') ?? params.get('pack');
    if (category && category !== 'all' && validNode(category))
      return album && validNode(album) ? ['audio', kind, category, album] : ['audio', kind, category];
    return ['audio', kind];
  }
  if (kind === 'audio') return ['audio'];
  if (kind === 'animation') return ['animation'];
  if (kind === 'effect') return ['vfx'];
  if (kind === 'tool') return ['tools'];
  if (style) return ['visual', legacyLooks[style] ?? style];
  return kind ? ['visual'] : [];
}

export function CatalogueScreen() {
  const location = useLocation();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const state = location.state as { from?: string } | null;
  const from = state?.from?.startsWith('/') && !state.from.startsWith('//') ? state.from : undefined;
  const gameMatch = from && /^\/g\/([^/?]+)(?:[/?]|$)/.exec(from);
  const gameId = params.get('game') ?? (gameMatch ? gameMatch[1] : undefined);
  const user = useSession().data;
  const thread = useThreadAccess(user?.user.id, user?.session.id);
  const game = useQuery({
    queryKey: ['allowlist-game', gameId, user?.user.id],
    queryFn: () => getGame(gameId!),
    enabled: !!gameId,
    retry: false,
  });
  const [search, setSearch] = useState(params.get('q') ?? '');
  const query = params.get('q') ?? '';
  useEffect(() => {
    if (search.trim() === query) return;
    const timer = window.setTimeout(
      () =>
        setParams(
          (current) => {
            const next = new URLSearchParams(current);
            if (search.trim()) next.set('q', search.trim());
            else next.delete('q');
            return next;
          },
          { replace: true, state },
        ),
      180,
    );
    return () => window.clearTimeout(timer);
  }, [search, query, setParams, state]);

  const path = useMemo(() => browsePath(params), [params]);
  const scrollRef = useRef<HTMLElement>(null);
  const pathKey = JSON.stringify(path);
  useEffect(() => {
    if (scrollRef.current) scrollRef.current.scrollTop = 0;
  }, [pathKey]);
  const kind = params.get('kind');
  const album = params.get('open') ?? params.get('pack');
  const linkedAlbum = !params.has('browse') && path[0] === 'audio' && path.length === 2 && !!album && validNode(album);
  const initialPacks = useMemo(
    () => [...new Set([...params.getAll('pack'), ...params.getAll('fpack'), ...(linkedAlbum && album ? [album] : [])])],
    [album, linkedAlbum, params],
  );
  const context =
    gameId && game.data && game.data.canEdit !== false
      ? {
          id: game.data.id,
          name: game.data.title,
          image: game.data.coverUrl ?? game.data.logoUrl,
          comingSoonLogo: game.data.releaseState === 'coming_soon' && !game.data.coverUrl && !!game.data.logoUrl,
        }
      : undefined;
  const returnBranch = from ? new URL(from, window.location.origin).searchParams.get('v')?.trim() || 'main' : 'main';
  const branches = useBranches(context && returnBranch !== 'main' ? context.id : null);
  const jobBranch = jobBranchName(returnBranch, branches.data);
  const chatOff = jobBranch !== 'main' || (!!game.data && !mayChat(game.data, user?.user.id));
  function changePath(next: readonly string[]) {
    const nextParams = new URLSearchParams(params);
    for (const key of ['at', 'style', 'sub', 'pack', 'open', 'genre', 'kind', 'browse', 'fpack', 'ftype', 'ftag'])
      nextParams.delete(key);
    if (!next.length) nextParams.set('browse', '');
    for (const id of next) nextParams.append('browse', id);
    setParams(nextParams, { replace: next.length <= path.length, state });
  }

  function back() {
    if (path[0] === 'audio') changePath(linkedAlbum ? path : path.slice(0, -1));
    else navigate(from ?? '/all');
  }

  return (
    <section className="catalogue-screen" ref={scrollRef}>
      <GlowBackdrop presentation="canvas" />
      <GlassPinnedNav className="catalogue-header">
        <GlassOrb aria-label="Back" className="catalogue-back" onClick={back}>
          <CatalogueIcon name="back" size={20} asDrawn />
        </GlassOrb>
        <h1>Catalogue</h1>
        <CatalogueSearch value={search} onChange={setSearch} />
      </GlassPinnedNav>
      {gameId && game.isPending ? (
        <p role="status">Loading game assets…</p>
      ) : (
        <AssetBrowser
          key={context?.id ?? 'catalogue'}
          game={context}
          query={query}
          initialPath={path}
          initialPacks={initialPacks}
          assetTypes={params.has('sub') && params.get('sub') !== 'all' ? [params.get('sub')!] : params.getAll('ftype')}
          initialTag={params.get('ftag') ?? undefined}
          // VFX holds effects of every kind of card.
          kinds={kind && kind !== 'effect' && legacyKinds.has(kind) ? [kind] : undefined}
          // What New Game's chat waits for stays out of the creator's own chat.
          reviewDraftKey={!context && from?.startsWith('/new') ? newGameAssetDraftKey : undefined}
          onPathChange={changePath}
          onOpenAsset={(asset, camera) => {
            const detail = new URLSearchParams();
            const rigId = params.get('rig');
            if (rigId) detail.set('rig', rigId);
            if (camera) detail.set('camera', camera);
            navigate(`/all/catalogue/asset/${encodeURIComponent(asset.id)}${detail.size ? `?${detail}` : ''}`, {
              state: { from, catalogue: true },
            });
          }}
          onAttach={
            context && chatOff
              ? undefined
              : (items) => {
                  if (context && gameId) {
                    const returnPath = from?.includes('mode=edit')
                      ? from
                      : `/g/${encodeURIComponent(gameId)}?mode=edit`;
                    stageChatAssets(editorAssetDraftKey(gameId, jobBranch), items);
                    useDock.getState().startEdit({ gameId, branchId: jobBranch, title: context.name });
                    navigate(returnPath);
                  } else if (from?.startsWith('/new') || !thread) {
                    stageChatAssets(newGameAssetDraftKey, items);
                    navigate(from?.startsWith('/new') ? from : '/new');
                  } else {
                    stageChatAssets(executorAssetDraftKey, items);
                    openThread();
                  }
                }
          }
        />
      )}
    </section>
  );
}
