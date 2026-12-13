import { useQuery } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { useLocation, useNavigate, useSearchParams } from 'react-router';

import { AssetBrowser } from '../../components/asset-browser/AssetBrowser';
import { CatalogueIcon, CatalogueSearch, GlassOrb } from '../../components/glass';
import {
  editorAssetDraftKey,
  executorAssetDraftKey,
  newGameAssetDraftKey,
  stageChatAssets,
} from '../../features/build-chat/asset-draft';
import { useDock } from '../../features/build-chat/dock';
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

function browsePath(params: URLSearchParams): string[] {
  if (params.has('browse'))
    return params
      .getAll('browse')
      .filter((id) => /^[a-z0-9][a-z0-9_-]{0,99}$/.test(id))
      .slice(0, 4);
  const kind = params.get('kind') ?? params.get('at');
  const style = params.get('style');
  if (kind && legacyAudio.has(kind)) return ['audio', kind];
  if (kind === 'audio') return ['audio'];
  if (kind === 'animation') return ['animation'];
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

  const path = browsePath(params);
  const kind = params.get('kind');
  const context =
    gameId && game.data && game.data.canEdit !== false
      ? { id: game.data.id, name: game.data.title, image: game.data.coverUrl ?? game.data.logoUrl }
      : undefined;
  const returnBranch = from ? new URL(from, window.location.origin).searchParams.get('v')?.trim() || 'main' : 'main';
  const branches = useBranches(context && returnBranch !== 'main' ? context.id : null);

  return (
    <section className="catalogue-screen">
      <header className="catalogue-header">
        <GlassOrb aria-label="Back" className="catalogue-back" onClick={() => navigate(from ?? '/all')}>
          <CatalogueIcon name="back" size={20} />
        </GlassOrb>
        <h1>Catalogue</h1>
        <CatalogueSearch value={search} onChange={setSearch} />
      </header>
      {gameId && game.isPending ? (
        <p role="status">Loading game assets…</p>
      ) : (
        <AssetBrowser
          key={context?.id ?? 'catalogue'}
          game={context}
          query={query}
          initialPath={path}
          initialPacks={[...params.getAll('pack'), ...params.getAll('fpack')]}
          assetTypes={params.has('sub') && params.get('sub') !== 'all' ? [params.get('sub')!] : params.getAll('ftype')}
          initialTag={params.get('ftag') ?? undefined}
          kinds={kind && legacyKinds.has(kind) ? [kind] : undefined}
          onPathChange={(next) => {
            const nextParams = new URLSearchParams(params);
            for (const old of ['at', 'style', 'sub', 'pack', 'open', 'kind', 'browse', 'fpack', 'ftype', 'ftag'])
              nextParams.delete(old);
            if (!next.length) nextParams.set('browse', '');
            for (const id of next) nextParams.append('browse', id);
            if (query) nextParams.set('q', query);
            else nextParams.delete('q');
            setParams(nextParams, { state });
          }}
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
            context && returnBranch !== 'main' && branches.isPending
              ? undefined
              : (items) => {
                  if (context && gameId) {
                    const returnPath = from?.includes('mode=edit')
                      ? from
                      : `/g/${encodeURIComponent(gameId)}?mode=edit`;
                    const branch = jobBranchName(returnBranch, branches.data);
                    stageChatAssets(editorAssetDraftKey(gameId, branch), items);
                    useDock.getState().startEdit({ gameId, branchId: branch, title: context.name });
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
