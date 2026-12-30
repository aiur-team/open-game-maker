import { useMutation } from '@tanstack/react-query';
import { useState } from 'react';

import { GlassMenuItem } from '../../../components/glass';
import { Icon } from '../../../components/Icon';
import { api, ApiError, refusal } from '../../../lib/api/client';
import { blockedText, leftOutText, type ForkOffer, type OfferableVersion } from './forks-types';

function offerErrorText(error: Error): string {
  if (error instanceof ApiError && error.status === 422) return 'This uses assets the original’s players can’t have';
  if (refusal(error, 'offer_saves_waiting'))
    return 'Your last changes are still being saved. Try again in a few minutes.';
  return 'Couldn’t offer this change';
}

/** A copy's versions with changes, each offered back to the original with a tap. It keeps what was sent while hidden. */
export function OfferBack({
  gameId,
  original,
  versions,
  becomesPublic,
}: {
  gameId: string;
  /** The original's title; nothing shows without it. */
  original: string | undefined;
  versions: OfferableVersion[];
  /** Everyone can read the original's files, and not this copy's. */
  becomesPublic: boolean;
}) {
  const offer = useMutation({
    mutationFn: ({ id: branchId, fromRev }: OfferableVersion) =>
      api<ForkOffer>(`/games/${encodeURIComponent(gameId)}/offers`, { method: 'POST', json: { branchId, fromRev } }),
  });
  const [offered, setOffered] = useState<ReadonlyMap<string, ForkOffer>>(new Map());
  if (original === undefined) return null;
  return (
    <>
      {versions.length > 0 ? (
        <div className="mf-rows" role="group" aria-label={`Offer back to ${original}`}>
          {versions.map((version) => (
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
                      : `Offer to ${original}`}
                </small>
              </span>
            </GlassMenuItem>
          ))}
        </div>
      ) : null}
      {becomesPublic && versions.some(({ blocked }) => blocked === null) ? (
        <p className="mf-note">Everyone can read the files of {original}, so also your change once it is taken.</p>
      ) : null}
      {versions.map((version) => {
        const note = version.blocked
          ? blockedText(version.blocked, original)
          : leftOutText(offered.get(version.id)?.leftOut);
        return note ? (
          <p key={version.id} className="mf-note" role="status">
            {versions.length > 1 ? `${version.name}: ${note}` : note}
          </p>
        ) : null;
      })}
      {offer.isError ? <p role="alert">{offerErrorText(offer.error)}</p> : null}
    </>
  );
}
