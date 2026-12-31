import type { OfferContents } from '@ogm/contracts/browser';
import { useMutation, useQuery } from '@tanstack/react-query';
import { useState } from 'react';

import { GlassButton, GlassMenuItem } from '../../../components/glass';
import { Icon } from '../../../components/Icon';
import { api, ApiError, refusal } from '../../../lib/api/client';
import { offerRefusal } from '../../../routes/game/merge/offer-refusal';
import { isEmptyOffer, OfferedChanges } from './OfferedChanges';
import { blockedText, leftOutText, type ForkOffer, type OfferableVersion } from './forks-types';

function offerErrorText(error: Error, otherwise: string, original: string): string {
  const named = offerRefusal(error, original);
  if (named) return named;
  if (refusal(error, 'no_change')) return 'No changes yet';
  if (error instanceof ApiError && error.status === 422) return 'This uses assets the original’s players can’t have';
  if (refusal(error, 'offer_saves_waiting'))
    return 'Your last changes are still being saved. Try again in a few minutes.';
  return otherwise;
}

const nameOf = ({ name, fromRev, blocked }: OfferableVersion) =>
  name !== 'main' ? name : fromRev > 1 && !blocked ? 'My changes since the last build' : 'All my changes';

/** A copy's versions with changes: a tap shows what is in one, and there it is sent. It keeps what was sent while hidden. */
export function OfferBack({
  gameId,
  original,
  versions,
  becomesPublic,
  listed,
}: {
  gameId: string;
  /** The original's title; nothing shows without it. */
  original: string | undefined;
  versions: OfferableVersion[];
  /** Everyone can read the original's files, and not this copy's. */
  becomesPublic: boolean;
  /** A tap on a version first shows what is in it; without this it sends at once. */
  listed: boolean;
}) {
  const offer = useMutation({
    mutationFn: ({ id: branchId, fromRev }: OfferableVersion) =>
      api<ForkOffer>(`/games/${encodeURIComponent(gameId)}/offers`, { method: 'POST', json: { branchId, fromRev } }),
  });
  const [offered, setOffered] = useState<ReadonlyMap<string, ForkOffer>>(new Map());
  const [open, setOpen] = useState<string>();
  const chosen = versions.find(({ id, blocked }) => id === open && blocked === null);
  const contents = useQuery({
    queryKey: ['game', gameId, 'offerable-versions', 'contents', open],
    queryFn: () =>
      api<{ contents: OfferContents | null }>(
        `/games/${encodeURIComponent(gameId)}/offerable/${encodeURIComponent(open!)}`,
      ),
    enabled: chosen !== undefined && original !== undefined,
    staleTime: 0,
    gcTime: 0,
    retry: false,
  });
  const read = contents.data?.contents;
  /* Git can't compare the two games, so only a range of the design's changes can go. */
  const range = read === null ? chosen?.asRange : undefined;
  const empty = read ? isEmptyOffer(read) : false;
  const send = (version: OfferableVersion) =>
    offer.mutate(version, {
      onSuccess: (made) => {
        setOffered((current) => new Map([...current, [version.id, made]]));
        setOpen(undefined);
      },
    });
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
              aria-expanded={
                listed && version.blocked === null && !offered.has(version.id) ? version.id === open : undefined
              }
              onClick={() =>
                listed ? setOpen((current) => (current === version.id ? undefined : version.id)) : send(version)
              }
            >
              {listed ? null : <Icon name="send" />}
              <span className="mf-grow">
                {nameOf(version)}
                {listed && !offered.has(version.id) && !version.blocked ? null : (
                  <small className="mf-sub">
                    {offered.has(version.id)
                      ? 'Offered'
                      : version.blocked
                        ? 'Can’t be offered yet'
                        : `Offer to ${original}`}
                  </small>
                )}
              </span>
              {listed ? <Icon name={version.id === open ? 'caretDown' : 'caretRight'} /> : null}
            </GlassMenuItem>
          ))}
        </div>
      ) : null}
      {chosen ? (
        <section className="mf-offer" aria-label={nameOf(chosen)}>
          {contents.isPending ? <p role="status">Looking at your changes…</p> : null}
          {contents.isError ? (
            <p role="alert">{offerErrorText(contents.error, 'Couldn’t read your changes', original)}</p>
          ) : null}
          {read ? <OfferedChanges contents={read} /> : null}
          {empty ? <p>No changes yet</p> : null}
          {range?.blocked ? <p>{blockedText(range.blocked, original)}</p> : null}
          {empty || range?.blocked ? null : (
            <GlassButton
              tone="go"
              block
              disabled={offer.isPending || !contents.isSuccess}
              onClick={() => send({ ...chosen, ...range })}
            >
              <Icon name="send" />
              Offer to {original}
            </GlassButton>
          )}
        </section>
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
      {offer.isError ? <p role="alert">{offerErrorText(offer.error, 'Couldn’t offer this change', original)}</p> : null}
    </>
  );
}
