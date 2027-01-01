import { MemberEstimate } from '@ogm/contracts/browser';
import { useQuery } from '@tanstack/react-query';
import { useId, useState } from 'react';
import { useNavigate } from 'react-router';

import { GlassButton, GlassComposerCost, GlassMenuItem, GlassOrb, GlassStatus } from '../../../components/glass';
import { Icon } from '../../../components/Icon';
import { api } from '../../../lib/api/client';
import { estimateQuote } from '../../build-chat/useEditComposerEstimate';
import { OfferedChanges } from './OfferedChanges';
import { leftOutText, STATUS, type ForkHistory, type ForkNode, type ForkOffer } from './forks-types';

export function ForkDetails({
  gameId,
  userId,
  sessionId,
  fork,
  offers,
  history,
  canManage,
  deciding,
  declining,
  onReview,
  onDecline,
  onNavigate,
}: {
  gameId: string;
  userId?: string;
  sessionId?: string;
  fork: ForkNode;
  offers: ForkOffer[];
  history: ForkHistory[];
  canManage: boolean;
  deciding: boolean;
  declining: boolean;
  onReview(offerId: string): void;
  onDecline(offerId: string): void;
  onNavigate?(): void;
}) {
  const navigate = useNavigate();
  const stagingId = useId();
  const [offerId, setOfferId] = useState(offers[0]?.id);
  const offer = offers.find((item) => item.id === offerId) ?? offers[0];
  const candidate = offer?.estimateSummary?.trim();
  const summary = candidate && candidate.length <= 2000 ? candidate : undefined;
  const estimate = useQuery({
    queryKey: ['fork-merge-estimate', gameId, fork.id, offer?.id, summary, userId, sessionId],
    enabled: canManage && Boolean(userId && offer && summary),
    retry: false,
    staleTime: 30_000,
    refetchInterval: 30_000,
    queryFn: async () => {
      const result = MemberEstimate.safeParse(
        await api<unknown>('/budget/estimate', { method: 'POST', json: { gameId, summary } }),
      );
      if (!result.success) throw new Error('Invalid estimate');
      const quote = estimateQuote(result.data);
      if (!quote) throw new Error('Estimate unavailable');
      return {
        quote,
        fits: result.data.fits && !result.data.allowance?.overBalance,
        overBalance: result.data.allowance?.overBalance === true,
      };
    },
  });
  const live = history.find((release) => release.live)?.version;
  const mergedInto = history.find((release) => release.id === fork.mergedIntoReleaseId)?.version;
  const features = canManage && offer ? (offer.features ?? []) : fork.features;
  const leftOut = canManage ? leftOutText(offer?.leftOut) : undefined;
  const currentEstimate = estimate.isFetching || estimate.isError ? undefined : estimate.data;
  if (deciding)
    return (
      <section className="fd-state" role="status" aria-live="polite">
        <div className="ogm-glass-orb ogm-tone-glass ogm-size-md orb" aria-hidden="true">
          <svg
            viewBox="0 0 24 24"
            width="22"
            height="22"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <path d="M5 12h14M13 6l6 6-6 6" />
          </svg>
        </div>
        <h2>Preparing {fork.title}</h2>
        <p>Opening the changes in a new version. Main stays unchanged.</p>
        <GlassButton tone="go" className="btn" block disabled>
          Preparing review…
        </GlassButton>
      </section>
    );
  return (
    <div className="fd-grid">
      <section className="fd-summary" aria-label="Selected fork">
        {canManage && <span className={`ft-pill ${fork.status}`}>{STATUS[fork.status]}</span>}
        <h2>{fork.title}</h2>
        <div className="ft-sub">
          By {fork.creatorName}
          {fork.status === 'merged' && mergedInto
            ? ` · merged into v${mergedInto}`
            : fork.versionsAhead === null
              ? ''
              : ` · ${fork.versionsAhead} ${fork.versionsAhead === 1 ? 'version' : 'versions'} ahead`}
        </div>
        <div className="fd-compare">
          <span className="fd-version">
            Based on <strong>{fork.baseVersion ? `v${fork.baseVersion}` : 'unknown'}</strong>
          </span>
          <span className="fd-version">
            Main <strong>{live ? `v${live}` : 'unknown'}</strong>
          </span>
        </div>
      </section>
      <section className="fd-features">
        <h3>
          {fork.featuresScope === 'history' && !(canManage && offer)
            ? 'Known release changes'
            : fork.featuresComplete === false && !(canManage && offer)
              ? 'Latest release changes'
              : 'What’s new'}
        </h3>
        {features.length ? (
          features.map((feature, index) => (
            <details className="fd-feature" key={`${index}-${feature.text}`}>
              <summary>
                {feature.text}
                <svg
                  viewBox="0 0 24 24"
                  width="18"
                  height="18"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden="true"
                >
                  <path d="M6 9l6 6 6-6" />
                </svg>
              </summary>
              <p>{feature.description ?? 'No further details recorded.'}</p>
            </details>
          ))
        ) : canManage && offer?.contents ? null : (
          <p className="sub">No feature summaries available.</p>
        )}
        {canManage && offer?.contents ? <OfferedChanges contents={offer.contents} from={fork.creatorName} /> : null}
        {leftOut ? <p className="sub">{leftOut}</p> : null}
      </section>
      <div className="fd-actions">
        <GlassButton
          className="btn"
          block
          disabled={!fork.canPlay}
          onClick={() => {
            onNavigate?.();
            navigate(`/g/${encodeURIComponent(fork.id)}?mode=play`);
          }}
        >
          Play this fork
        </GlassButton>
        {canManage &&
          (offer ? (
            <>
              {offers.length > 1 && (
                <div role="group" aria-label="Offered changes">
                  {offers.map((item) => (
                    <GlassMenuItem
                      key={item.id}
                      aria-pressed={item.id === offer.id}
                      onClick={() => setOfferId(item.id)}
                    >
                      {item.title}
                    </GlassMenuItem>
                  ))}
                </div>
              )}
              <div className="fd-cost">
                <span className="sub">Estimated merge cost</span>
                <span className="cost-pills">
                  {estimate.isFetching ? (
                    <span className="glass-composer-cost">Estimating…</span>
                  ) : currentEstimate ? (
                    <GlassComposerCost quote={currentEstimate.quote} />
                  ) : (
                    <span className="glass-composer-cost">Estimate unavailable</span>
                  )}
                </span>
              </div>
              {currentEstimate && !currentEstimate.fits && (
                <span className="fd-cost-note">
                  {currentEstimate.overBalance
                    ? 'Not enough Minerals for this merge.'
                    : 'Your current edit limit does not allow this merge.'}
                </span>
              )}
              <section className="fork-staging" id={stagingId} aria-label="Staging step">
                <GlassStatus tone="soon">Unavailable</GlassStatus>
                <h4>Test in staging</h4>
                <p>
                  Private staging isn’t available yet, so direct merge is disabled. Review offer opens a new version;
                  main stays unchanged.
                </p>
              </section>
              <GlassButton tone="go" className="btn" block disabled aria-describedby={stagingId}>
                Merge into main
              </GlassButton>
              {offer.senderLostAccess ? (
                <p className="sub">
                  {fork.creatorName} no longer has access to this copy. You can read and decline the offer, but not take
                  it.
                </p>
              ) : null}
              <GlassButton
                className="btn"
                block
                disabled={declining || offer.senderLostAccess}
                onClick={() => onReview(offer.id)}
              >
                Review offer
              </GlassButton>
              <GlassOrb
                size="sm"
                disabled={declining}
                aria-label={`Decline ${offer.title}`}
                onClick={() => onDecline(offer.id)}
              >
                <Icon name="close" />
              </GlassOrb>
            </>
          ) : (
            <>
              <div className="sub">
                {fork.status === 'merged'
                  ? `Merged into main${mergedInto ? ` at v${mergedInto}` : ''}.`
                  : `Waiting for ${fork.creatorName} to offer these changes.`}
              </div>
              <GlassButton tone="go" className="btn" block disabled>
                Merge into main
              </GlassButton>
            </>
          ))}
      </div>
    </div>
  );
}
