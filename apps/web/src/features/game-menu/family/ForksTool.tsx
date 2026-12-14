import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useId, useState } from 'react';
import { Link, useNavigate } from 'react-router';

import { GlassMenuItem, GlassOrb, GlassPlayButton, GlassRow } from '../../../components/glass';
import { Icon } from '../../../components/Icon';
import { api, ApiError } from '../../../lib/api/client';

type Offer = { id: string; title: string; from: { id: string; title: string }; creatorName: string };
type Forks = {
  forkedFrom: { id: string; title: string } | null;
  forkReleaseId: string | null;
  canOffer: boolean;
  forks: Array<{ id: string; title: string; creatorName: string; published: boolean }>;
  offers: Offer[];
};
type Version = { id: string; name: string; status: string; headRev: number };

const gamePath = (gameId: string) => `/g/${encodeURIComponent(gameId)}`;
/** A row that is a link takes the list row's look. */
const ROW_LINK = 'ogm-glass-row ogm-glass-menu-item mf-act';

/**
 * The game this one was copied from, the published copies of it, and making your own copy. A copy's maker offers a
 * version's changes back; the original's owner reviews an offer in a new version (the merge screen) or declines it.
 */
export function ForksTool({ gameId, onNavigate }: { gameId: string; onNavigate?(): void }) {
  const forkTitleId = useId();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const forks = useQuery({
    queryKey: ['game', gameId, 'forks'],
    queryFn: () => api<Forks>(`/games/${encodeURIComponent(gameId)}/forks`),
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
        queryClient.invalidateQueries({ queryKey: ['game', gameId, 'forks'] }),
      ]);
      onNavigate?.();
      navigate(`${gamePath(game.id)}?mode=edit`);
    },
  });
  const data = forks.data;
  const versions = useQuery({
    queryKey: ['game', gameId, 'offerable-versions'],
    queryFn: () => api<{ branches: Version[] }>(`/games/${encodeURIComponent(gameId)}/branches`),
    enabled: data?.canOffer === true,
  });
  const offerable = (versions.data?.branches ?? []).filter(
    (branch) => branch.status === 'active' && branch.headRev > 0,
  );
  const offer = useMutation({
    mutationFn: (branchId: string) =>
      api<Offer>(`/games/${encodeURIComponent(gameId)}/offers`, { method: 'POST', json: { branchId } }),
  });
  const [offered, setOffered] = useState<ReadonlySet<string>>(new Set());
  const review = useMutation({
    mutationFn: (offerId: string) =>
      api<{ plan: { id: string; targetBranchId: string } }>(
        `/games/${encodeURIComponent(gameId)}/offers/${encodeURIComponent(offerId)}/take`,
        { method: 'POST' },
      ),
    onSuccess: async ({ plan }) => {
      await queryClient.invalidateQueries({ queryKey: ['game', gameId, 'forks'] });
      onNavigate?.();
      const target = new URLSearchParams({ target: plan.targetBranchId });
      navigate(`${gamePath(gameId)}/merge/${encodeURIComponent(plan.id)}?${target}`);
    },
  });
  const decline = useMutation({
    mutationFn: (offerId: string) =>
      api(`/games/${encodeURIComponent(gameId)}/offers/${encodeURIComponent(offerId)}/decline`, { method: 'POST' }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['game', gameId, 'forks'] }),
  });
  const deciding = review.isPending || decline.isPending;
  return (
    <>
      {forks.isPending ? <p className="mf-note">Loading…</p> : null}
      {forks.isError ? <p role="alert">Forks unavailable</p> : null}
      {data && (data.forkedFrom || data.forks.length > 0) ? (
        <div className="mf-rows">
          {data.forkedFrom ? (
            <Link className={ROW_LINK} to={gamePath(data.forkedFrom.id)} onClick={onNavigate}>
              <Icon name="games" />
              <span className="mf-grow">
                {data.forkedFrom.title}
                <small className="mf-sub">Original</small>
              </span>
            </Link>
          ) : null}
          {data.forks.map((fork) => (
            <GlassRow key={fork.id} className="mf-act">
              <GlassPlayButton
                to={`${gamePath(fork.id)}?mode=play`}
                aria-describedby={`${forkTitleId}-${fork.id}`}
                onClick={onNavigate}
              />
              <span className="mf-grow" id={`${forkTitleId}-${fork.id}`}>
                {fork.title}
                <small className="mf-sub">
                  {fork.published ? fork.creatorName : `${fork.creatorName} · Not published`}
                </small>
              </span>
            </GlassRow>
          ))}
        </div>
      ) : null}
      {data && data.offers.length > 0 ? (
        <div className="mf-rows" role="group" aria-label="Offered back">
          {data.offers.map((item) => (
            <GlassRow key={item.id} className="mf-act">
              <Icon name="fork" />
              <span className="mf-grow">
                {item.title}
                <small className="mf-sub">From {item.from.title}</small>
              </span>
              <GlassOrb
                size="sm"
                aria-label={`Decline ${item.title}`}
                disabled={deciding}
                onClick={() => decline.mutate(item.id)}
              >
                <Icon name="close" />
              </GlassOrb>
              <GlassOrb
                size="sm"
                aria-label={`Review ${item.title}`}
                disabled={deciding}
                onClick={() => review.mutate(item.id)}
              >
                <Icon name="compare" />
              </GlassOrb>
            </GlassRow>
          ))}
        </div>
      ) : null}
      {review.isError ? (
        <p role="alert">
          {review.error instanceof ApiError && review.error.status === 422
            ? 'This change uses assets your game’s players can’t have'
            : 'Couldn’t open this change'}
        </p>
      ) : null}
      {data?.forkedFrom && offerable.length > 0 ? (
        <div className="mf-rows" role="group" aria-label={`Offer back to ${data.forkedFrom.title}`}>
          {offerable.map((version) => (
            <GlassMenuItem
              key={version.id}
              className="mf-act"
              disabled={offer.isPending || offered.has(version.id)}
              onClick={() =>
                offer.mutate(version.id, {
                  onSuccess: () => setOffered((current) => new Set([...current, version.id])),
                })
              }
            >
              <Icon name="send" />
              <span className="mf-grow">
                {version.name === 'main' ? 'All my changes' : version.name}
                <small className="mf-sub">
                  {offered.has(version.id) ? 'Offered' : `Offer to ${data.forkedFrom!.title}`}
                </small>
              </span>
            </GlassMenuItem>
          ))}
        </div>
      ) : null}
      {offer.isError ? (
        <p role="alert">
          {offer.error instanceof ApiError && offer.error.status === 422
            ? 'This uses assets the original’s players can’t have'
            : 'Couldn’t offer this change'}
        </p>
      ) : null}
      {data?.forkReleaseId ? (
        <div className="mf-rows">
          <GlassMenuItem className="mf-act" disabled={fork.isPending} onClick={() => fork.mutate(data.forkReleaseId!)}>
            <Icon name="fork" />
            <span className="mf-grow">{fork.isPending ? 'Creating fork…' : 'Fork this game'}</span>
          </GlassMenuItem>
        </div>
      ) : null}
      {fork.isError ? (
        <p role="alert">
          {fork.error instanceof ApiError && fork.error.status === 422
            ? 'This game uses assets that can’t be copied'
            : 'Couldn’t create your fork'}
        </p>
      ) : null}
    </>
  );
}
