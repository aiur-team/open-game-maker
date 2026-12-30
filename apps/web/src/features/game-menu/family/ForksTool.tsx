import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router';

import { GlassButton, GlassDialog, GlassMenuItem, GlassOrb } from '../../../components/glass';
import { Icon } from '../../../components/Icon';
import { api, apiFetch, ApiError } from '../../../lib/api/client';
import { useSession } from '../../../lib/api/session';
import { useViewAs } from '../../../lib/api/view-as';
import { useAdminMe } from '../../../routes/admin/api';
import { forkErrorText, forkRefusalText } from './fork-refusal';
import { ForkDetails } from './ForkDetails';
import { ForksTree } from './ForksTree';
import {
  authorizedPlayerForks,
  blockedText,
  forkNodes,
  leftOutText,
  normalizeForks,
  playerForks,
  publisherForks,
  type ForkOffer,
  type Forks,
  type OfferableVersion,
} from './forks-types';

const gamePath = (gameId: string) => `/g/${encodeURIComponent(gameId)}`;
// The board's back chevron and background glows (ForksTree.dc.html lines 59-61).
const BACK = (
  <svg
    viewBox="0 0 24 24"
    width="18"
    height="18"
    fill="none"
    stroke="currentColor"
    strokeWidth="2.2"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
  >
    <path d="M15 5l-7 7 7 7" />
  </svg>
);
const GLOWS = (
  <div className="glows" aria-hidden="true">
    <i />
    <i />
    <i />
    <i />
  </div>
);
/** A row that is a link takes the list row's look. */
const ROW_LINK = 'ogm-glass-row ogm-glass-menu-item mf-act';

/**
 * The game this one was copied from, the published copies of it, and making your own copy. A copy's maker offers a
 * version's changes back; the original's owner reviews an offer in a new version (the merge screen) or declines it.
 */
export function ForksTool({ gameId, onNavigate, onBack }: { gameId: string; onNavigate?(): void; onBack?(): void }) {
  const [selected, setSelected] = useState<string>();
  const backRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (selected) backRef.current?.focus();
  }, [selected]);
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const session = useSession().data;
  const userId = session?.user.id;
  const sessionId = session?.session?.id;
  const account = useAdminMe(Boolean(session));
  const access = account.attested && account.data?.user.id === userId ? account.data : undefined;
  const accessScope = access ? `${access.capability}:${access.platformRole}` : undefined;
  const player = access?.platformRole === 'qa' || (access?.capability === 'player' && access.platformRole !== 'admin');
  const viewAs = useViewAs(userId);
  const forksKey = ['game', gameId, 'forks', userId, sessionId, accessScope] as const;
  const forks = useQuery({
    queryKey: forksKey,
    enabled: Boolean(userId && accessScope),
    staleTime: 0,
    refetchOnMount: 'always',
    queryFn: async () => {
      const response = await apiFetch(`/games/${encodeURIComponent(gameId)}/forks`);
      const body: unknown = await response.json().catch(() => null);
      if (!response.ok) throw new ApiError(response.status, body);
      const capability = response.headers.get('x-ogm-capability');
      const platformRole = response.headers.get('x-ogm-platform-role');
      return {
        data: normalizeForks(body as Forks),
        userId: response.headers.get('x-ogm-user-id'),
        scope: capability && platformRole ? `${capability}:${platformRole}` : undefined,
      };
    },
  });
  const fork = useMutation({
    mutationFn: (releaseId: string) =>
      api<{ game: { id: string } }>(`/games/${encodeURIComponent(gameId)}/fork`, {
        method: 'POST',
        json: { releaseId, visibility: 'private' },
      }),
    onSuccess: async ({ game }) => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['games'] }),
        queryClient.invalidateQueries({ queryKey: forksKey }),
      ]);
      onNavigate?.();
      navigate(`${gamePath(game.id)}?mode=edit`);
    },
  });
  const snapshot =
    accessScope && forks.isFetchedAfterMount && !forks.isFetching && !forks.isError ? forks.data : undefined;
  const sameUser = snapshot?.userId === userId;
  const sameScope = snapshot?.scope === accessScope;
  const preview = viewAs === 'player' || viewAs === 'creator';
  const blocked = Boolean(snapshot && (!sameUser || !snapshot.scope || (!sameScope && !preview)));
  const response = !blocked && sameUser ? snapshot?.data : undefined;
  const data = response
    ? !sameScope
      ? playerForks(response)
      : player
        ? authorizedPlayerForks(response)
        : publisherForks(response)
    : undefined;
  const versions = useQuery({
    queryKey: ['game', gameId, 'offerable-versions', userId, sessionId, accessScope],
    queryFn: () => api<{ versions: OfferableVersion[] }>(`/games/${encodeURIComponent(gameId)}/offerable`),
    enabled: Boolean(userId && accessScope) && !player && data?.canOffer === true && viewAs !== 'player',
    staleTime: 0,
    refetchOnMount: 'always',
  });
  const offerable = !player && data?.canOffer && !versions.isError ? (versions.data?.versions ?? []) : [];
  const offer = useMutation({
    mutationFn: ({ id: branchId, fromRev }: OfferableVersion) =>
      api<ForkOffer>(`/games/${encodeURIComponent(gameId)}/offers`, { method: 'POST', json: { branchId, fromRev } }),
  });
  const [offered, setOffered] = useState<ReadonlyMap<string, ForkOffer>>(new Map());
  const review = useMutation({
    mutationFn: (offerId: string) =>
      api<{ plan: { id: string; targetBranchId: string } }>(
        `/games/${encodeURIComponent(gameId)}/offers/${encodeURIComponent(offerId)}/take`,
        { method: 'POST' },
      ),
    onSuccess: async ({ plan }) => {
      await queryClient.invalidateQueries({ queryKey: forksKey });
      onNavigate?.();
      const target = new URLSearchParams({ target: plan.targetBranchId });
      navigate(`${gamePath(gameId)}/merge/${encodeURIComponent(plan.id)}?${target}`);
    },
  });
  const decline = useMutation({
    mutationFn: (offerId: string) =>
      api(`/games/${encodeURIComponent(gameId)}/offers/${encodeURIComponent(offerId)}/decline`, { method: 'POST' }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: forksKey }),
  });
  const nodes = data ? forkNodes(data) : [];
  const selectedFork = nodes.find((item) => item.id === selected);
  const close = () => {
    if (review.isPending) return;
    if (selectedFork) setSelected(undefined);
    else onBack?.();
  };
  const live = data?.history.find((release) => release.live);
  return (
    <GlassDialog
      title={selectedFork ? 'Fork details' : 'Forks'}
      onClose={close}
      className="mf fork-screen g ft-screen"
      placement="fullscreen"
      gameOverlay
      renderHeading={(title, id) => (
        <header className="ft-head">
          <GlassOrb
            ref={backRef}
            size="sm"
            aria-label={selectedFork ? 'Back to forks' : 'Back to game'}
            onClick={close}
            disabled={review.isPending}
          >
            {BACK}
          </GlassOrb>
          <div>
            <h1 className="h1" id={id}>
              {title}
            </h1>
            {data?.gameTitle && (
              <div className="sub">
                {data.gameTitle}
                {live ? ` · main is v${live.version}` : ''}
              </div>
            )}
          </div>
        </header>
      )}
    >
      {GLOWS}
      <div className="ft-body">
        {forks.isPending && !account.isError ? <p className="mf-note">Loading…</p> : null}
        {account.isError || forks.isError || blocked ? <p role="alert">Forks unavailable</p> : null}
        {data && selectedFork ? (
          <ForkDetails
            key={selectedFork.id}
            gameId={gameId}
            userId={userId}
            sessionId={sessionId}
            fork={selectedFork}
            offers={data.offers.filter((item) => item.from.id === selectedFork.id)}
            history={data.history}
            canManage={data.canManageForks}
            deciding={review.isPending}
            declining={decline.isPending}
            onReview={(offerId) => review.mutate(offerId)}
            onDecline={(offerId) => decline.mutate(offerId)}
            onNavigate={onNavigate}
          />
        ) : data ? (
          <ForksTree
            history={data.history}
            forks={nodes}
            onSelect={(item) => setSelected(item.id)}
            onFork={data.forkReleaseId ? () => fork.mutate(data.forkReleaseId!) : undefined}
            forking={fork.isPending}
            copyOf={data.forkedFrom?.title}
          />
        ) : null}
        {data && !selectedFork && data.forkedFrom ? (
          <div className="mf-rows">
            <Link className={ROW_LINK} to={gamePath(data.forkedFrom.id)} onClick={onNavigate}>
              <Icon name="games" />
              <span className="mf-grow">
                {data.forkedFrom.title}
                <small className="mf-sub">Original</small>
              </span>
            </Link>
          </div>
        ) : null}
        {review.isError ? (
          <p role="alert">
            {review.error instanceof ApiError && review.error.status === 422
              ? 'This change uses assets your game’s players can’t have'
              : 'Couldn’t open this change'}
          </p>
        ) : null}
        {decline.isError ? <p role="alert">Couldn’t decline this change.</p> : null}
        {data?.forkedFrom && !selectedFork && offerable.length > 0 ? (
          <div className="mf-rows" role="group" aria-label={`Offer back to ${data.forkedFrom.title}`}>
            {offerable.map((version) => (
              <GlassMenuItem
                key={version.id}
                className="mf-act"
                disabled={offer.isPending || offered.has(version.id) || version.blocked !== null}
                onClick={() =>
                  offer.mutate(version, {
                    onSuccess: (made) => setOffered((current) => new Map([...current, [version.id, made]])),
                  })
                }
              >
                <Icon name="send" />
                <span className="mf-grow">
                  {version.name !== 'main'
                    ? version.name
                    : version.fromRev > 1 && !version.blocked
                      ? 'My changes since the last build'
                      : 'All my changes'}
                  <small className="mf-sub">
                    {offered.has(version.id)
                      ? 'Offered'
                      : version.blocked
                        ? 'Can’t be offered yet'
                        : `Offer to ${data.forkedFrom!.title}`}
                  </small>
                </span>
              </GlassMenuItem>
            ))}
          </div>
        ) : null}
        {offerable.map((version) => {
          const note = version.blocked
            ? blockedText(version.blocked, data?.forkedFrom?.title ?? '')
            : leftOutText(offered.get(version.id)?.leftOut);
          return note && data?.forkedFrom && !selectedFork ? (
            <p key={version.id} className="mf-note" role="status">
              {offerable.length > 1 ? `${version.name}: ${note}` : note}
            </p>
          ) : null;
        })}
        {offer.isError ? (
          <p role="alert">
            {offer.error instanceof ApiError && offer.error.status === 422
              ? 'This uses assets the original’s players can’t have'
              : 'Couldn’t offer this change'}
          </p>
        ) : null}
        {data?.forkRefusal && !selectedFork ? (
          <p className="mf-note">{forkRefusalText(data.forkRefusal, data.forkTerms)}</p>
        ) : null}
        {fork.isError ? <p role="alert">{forkErrorText(fork.error)}</p> : null}
      </div>
      {data?.forkReleaseId && !selectedFork && nodes.length > 0 && (
        <div className="ft-footer">
          <GlassButton
            tone="create"
            className="btn new"
            block
            disabled={fork.isPending}
            onClick={() => fork.mutate(data.forkReleaseId!)}
          >
            {fork.isPending ? 'Creating fork…' : 'Fork this game'}
          </GlassButton>
        </div>
      )}
    </GlassDialog>
  );
}
