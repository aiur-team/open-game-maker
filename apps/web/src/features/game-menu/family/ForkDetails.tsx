import { MemberEstimate } from '@ogm/contracts/browser';
import { useQuery } from '@tanstack/react-query';
import { useId, useState } from 'react';
import { useNavigate } from 'react-router';

import {
  GlassButton,
  GlassComposerCost,
  GlassMenuItem,
  GlassOrb,
  GlassPane,
  GlassPlayButton,
  GlassStatus,
  GlassTag,
} from '../../../components/glass';
import { Icon } from '../../../components/Icon';
import { api } from '../../../lib/api/client';
import { estimateQuote } from '../../build-chat/useEditComposerEstimate';
import type { ForkHistory, ForkNode, ForkOffer } from './forks-types';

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
  const features = canManage && offer ? (offer.features ?? []) : fork.features;
  const currentEstimate = estimate.isFetching || estimate.isError ? undefined : estimate.data;
  if (deciding)
    return (
      <GlassPane strong className="fork-empty" role="status" aria-live="polite">
        <h3>Preparing {fork.title}</h3>
        <p>Opening the changes in a new version. Main stays unchanged.</p>
        <GlassButton disabled>Preparing review…</GlassButton>
      </GlassPane>
    );
  return (
    <div className="fork-details">
      <GlassPane strong className="fork-summary" aria-label="Selected fork">
        {canManage && (
          <GlassStatus tone={fork.status === 'offered' ? 'you' : fork.status === 'merged' ? 'soon' : 'work'}>
            {fork.status === 'offered' ? 'Offered' : fork.status === 'merged' ? 'Merged' : 'Open'}
          </GlassStatus>
        )}
        <h3>{fork.title}</h3>
        <p>
          By {fork.creatorName}
          {fork.versionsAhead === null
            ? ''
            : ` · ${fork.versionsAhead} ${fork.versionsAhead === 1 ? 'version' : 'versions'} ahead`}
        </p>
        <div className="fork-version-chips">
          <GlassTag>Based on {fork.baseVersion ? `v${fork.baseVersion}` : 'unknown'}</GlassTag>
          <GlassTag>Main {live ? `v${live}` : 'unknown'}</GlassTag>
        </div>
      </GlassPane>
      <section className="fork-features">
        <h3>
          {canManage && offer
            ? 'Known offered changes'
            : fork.featuresScope === 'history'
              ? 'Known release changes'
              : fork.featuresComplete === false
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
        ) : (
          <p>No feature summaries available.</p>
        )}
      </section>
      <div className="fork-actions">
        <GlassPlayButton
          wide
          tone="glass"
          label="Play this fork"
          disabled={!fork.canPlay}
          onClick={() => {
            onNavigate?.();
            navigate(`/g/${encodeURIComponent(fork.id)}?mode=play`);
          }}
        />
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
              <div className="fork-cost">
                <span>Estimated merge cost</span>
                {estimate.isFetching ? (
                  <span>Estimating…</span>
                ) : currentEstimate ? (
                  <GlassComposerCost quote={currentEstimate.quote} />
                ) : (
                  <span>Estimate unavailable</span>
                )}
              </div>
              {currentEstimate && !currentEstimate.fits && (
                <p>
                  {currentEstimate.overBalance
                    ? 'Not enough budget is available for this merge.'
                    : 'Your current edit limit does not allow this merge.'}
                </p>
              )}
              <section className="fork-staging" id={stagingId} aria-label="Staging step">
                <GlassStatus tone="soon">Unavailable</GlassStatus>
                <h4>Test in staging</h4>
                <p>
                  Private staging isn’t available yet, so direct merge is disabled. Review offer opens a new version;
                  main stays unchanged.
                </p>
              </section>
              <GlassButton tone="go" block disabled aria-describedby={stagingId}>
                Merge into main
              </GlassButton>
              <GlassButton block disabled={declining} onClick={() => onReview(offer.id)}>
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
              <p>
                {fork.status === 'merged'
                  ? 'Merged into main.'
                  : `Waiting for ${fork.creatorName} to offer these changes.`}
              </p>
              <GlassButton tone="go" block disabled>
                Merge into main
              </GlassButton>
            </>
          ))}
      </div>
    </div>
  );
}
