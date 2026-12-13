import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { Link, Navigate, useLocation, useNavigate } from 'react-router';

import type { RecordOutcome } from '@ogm/contracts/scores';
import type { ScreenRoute } from '../../app/screen';
import { StudioBackdrop } from '../../app/StudioChrome';
import { GlassButton, GlassCover, GlassSuccessMark } from '../../components/glass';
import { signOut } from '../../lib/api/auth';
import { api, ApiError } from '../../lib/api/client';
import { withDeadline } from '../../lib/api/deadline';
import { useSession } from '../../lib/api/session';
import { playLinkDenial, usePlayLink } from '../play/api';
import { PlayLinkMessage } from '../play/PlayScreen';
import { consumePendingClaim, loadPendingClaim, signInForClaim, storePendingClaim } from './pending-claim';
import './score-claim.css';

const scoresLinkClass = 'ogm-glass-button ogm-tone-glass ogm-size-lg ogm-block';
const invalidLink = 'Scan the score QR on your handheld.';
const retryMessage = 'Could not reach Open Game Maker. Try again.';

type ClaimResponse = {
  results: RecordOutcome[];
  device: { name: string };
  score: {
    gameId: string;
    gameTitle: string;
    coverUrl?: string | null;
    value: number;
    playerName?: string | null;
    at: string;
  };
};

type ClaimFailure = { message: string; action?: 'retry' | 'sign-in' | 'switch-account' };

function requestClaim(payload: string, preview: boolean, signal: AbortSignal) {
  return withDeadline(signal, (requestSignal) =>
    api<ClaimResponse>('/me/score-claims', {
      method: 'POST',
      json: preview ? { payload, preview: true } : { payload },
      signal: requestSignal,
    }),
  );
}

function claimFailure(error: unknown): ClaimFailure {
  if (error instanceof ApiError) {
    if (error.status === 401) return { message: 'Sign in to save this score.', action: 'sign-in' };
    if (error.status === 403 || error.status === 404) {
      return {
        message: 'This score is unavailable for your account. Open the link with the account paired to the handheld.',
        action:
          error.status === 404 &&
          typeof error.body === 'object' &&
          error.body !== null &&
          'error' in error.body &&
          error.body.error === 'device_not_found'
            ? 'switch-account'
            : undefined,
      };
    }
    if (error.status === 400 || error.status === 413 || error.status === 422) {
      return { message: 'This score link could not be verified. Scan the QR again on your handheld.' };
    }
  }
  return { message: retryMessage, action: 'retry' };
}

function formatClaimTime(at: string): string {
  const played = new Date(at);
  const now = new Date();
  const time = new Intl.DateTimeFormat(undefined, { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(
    played,
  );
  if (played.toDateString() === now.toDateString()) return `Today, ${time}`;
  return new Intl.DateTimeFormat(undefined, {
    month: 'short',
    day: 'numeric',
    year: played.getFullYear() === now.getFullYear() ? undefined : 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).format(played);
}

function ScoreClaimRoute() {
  const { hash, search } = useLocation();
  const navigate = useNavigate();
  const { data: session, isPending } = useSession();
  const nonce = new URLSearchParams(search).get('pending');
  // Existing game links can still own the bare /s URL.
  const shortLink = !hash && nonce === null;
  const legacyGame = usePlayLink(shortLink && !isPending ? 's' : '');
  const stored = hash ? '' : loadPendingClaim(nonce);
  const payload = hash.slice(1) || stored;
  const valid = /^[A-Za-z0-9_-]{1,2048}$/.test(payload);

  useEffect(() => {
    if (isPending || !valid) return;
    if (!session) {
      navigate(signInForClaim(stored ? nonce : storePendingClaim(payload)), { replace: true });
    } else if (nonce && stored) {
      // Restore the fragment only in the browser. Sign-in callbacks never carry the signed score.
      navigate(`/s#${stored}`, { replace: true });
      consumePendingClaim(nonce);
    }
  }, [isPending, navigate, nonce, payload, session, stored, valid]);

  if (shortLink && legacyGame.data) {
    return <Navigate replace to={`/all?${new URLSearchParams({ spotlight: legacyGame.data.id })}`} />;
  }
  if (shortLink && legacyGame.isError) {
    const denial = playLinkDenial(legacyGame.error);
    if (
      !session &&
      (denial === 'coming_soon' || (legacyGame.error instanceof ApiError && legacyGame.error.status === 401))
    ) {
      return <Navigate replace to="/signin?next=%2Fs" />;
    }
    if (denial !== 'missing') return <PlayLinkMessage denial={denial} />;
  }

  return (
    <main className="score-claim">
      <StudioBackdrop still />
      <div className="score-claim-page">
        <header className="score-claim-heading">
          <h1>Claim a score</h1>
        </header>
        {!valid ? (
          <p className="score-claim-message" role="status">
            {shortLink && legacyGame.isFetching ? 'Loading…' : invalidLink}
          </p>
        ) : session && !isPending ? (
          <ScoreClaim key={`${session.user.id}:${payload}`} payload={payload} userId={session.user.id} />
        ) : (
          <p className="score-claim-message" role="status">
            Loading score…
          </p>
        )}
      </div>
    </main>
  );
}

function ScoreClaim({ payload, userId }: { payload: string; userId: string }) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [preview, setPreview] = useState<ClaimResponse>();
  const [failure, setFailure] = useState<ClaimFailure>();
  const [previewAttempt, setPreviewAttempt] = useState(0);
  const [saving, setSaving] = useState(false);
  const [claimed, setClaimed] = useState(false);
  const request = useRef<AbortController | null>(null);
  const scores = useRef<HTMLAnchorElement>(null);

  useEffect(() => {
    const controller = new AbortController();
    // Let setup/cleanup replay cancel the abandoned preview before it sends a request.
    queueMicrotask(() => {
      if (controller.signal.aborted) return;
      void requestClaim(payload, true, controller.signal).then(
        (result) => {
          if (controller.signal.aborted) return;
          const outcome = result.results[0];
          if (outcome?.status === 'rejected' || outcome?.status === 'unsupported') {
            setFailure({ message: 'This score could not be saved. Sync it from your handheld instead.' });
            return;
          }
          setPreview(result);
          if (outcome?.status === 'duplicate') setClaimed(true);
        },
        (error: unknown) => {
          if (!controller.signal.aborted) setFailure(claimFailure(error));
        },
      );
    });
    return () => {
      controller.abort();
      request.current?.abort();
    };
  }, [payload, previewAttempt]);

  useEffect(() => {
    if (claimed) scores.current?.focus();
  }, [claimed]);

  async function claim() {
    if (!preview || request.current) return;
    const controller = new AbortController();
    request.current = controller;
    setSaving(true);
    setFailure(undefined);
    try {
      const result = await requestClaim(payload, false, controller.signal);
      if (controller.signal.aborted) return;
      const outcome = result.results[0];
      if (outcome?.status === 'accepted' || outcome?.status === 'flagged' || outcome?.status === 'duplicate') {
        setClaimed(true);
        void queryClient.invalidateQueries({ queryKey: ['games', userId] });
      } else {
        setFailure({ message: 'Could not save this score. Sync it from your handheld instead.' });
      }
    } catch (error) {
      if (!controller.signal.aborted) setFailure(claimFailure(error));
    } finally {
      request.current = null;
      if (!controller.signal.aborted) setSaving(false);
    }
  }

  function signIn() {
    navigate(signInForClaim(storePendingClaim(payload), 'reauth'), { replace: true });
  }

  async function switchAccount() {
    setSaving(true);
    const pending = storePendingClaim(payload);
    try {
      await signOut(undefined, signInForClaim(pending, 'switch-account'));
    } catch {
      if (pending) consumePendingClaim(pending);
      setFailure({ message: 'Could not sign out. Try again.', action: 'switch-account' });
      setSaving(false);
    }
  }

  function retry() {
    if (preview) void claim();
    else {
      setFailure(undefined);
      setPreviewAttempt((attempt) => attempt + 1);
    }
  }

  return (
    <>
      <div className="score-claim-body">
        {preview && (
          <>
            <GlassCover className="score-claim-cover" title={preview.score.gameTitle} image={preview.score.coverUrl} />
            <div className="score-claim-result">
              <strong className="score-claim-value">{preview.score.value.toLocaleString()}</strong>
              <p className="score-claim-detail">
                {[preview.score.playerName, preview.device.name].filter(Boolean).join(' · ')} ·{' '}
                <time dateTime={preview.score.at}>{formatClaimTime(preview.score.at)}</time>
              </p>
              {claimed && <GlassSuccessMark label="Claimed" />}
            </div>
          </>
        )}
        {failure ? (
          <p className="score-claim-message" role="alert">
            {failure.message}
          </p>
        ) : (
          !preview && (
            <p className="score-claim-message" role="status">
              Loading score…
            </p>
          )
        )}
      </div>
      <footer className="score-claim-footer">
        {claimed && preview ? (
          <Link
            className={scoresLinkClass}
            ref={scores}
            to={`/all?${new URLSearchParams({ spotlight: preview.score.gameId })}`}
          >
            Scores
          </Link>
        ) : failure?.action === 'sign-in' ? (
          <GlassButton tone="go" size="lg" block glow onClick={signIn}>
            Sign in
          </GlassButton>
        ) : failure?.action === 'switch-account' ? (
          <GlassButton tone="go" size="lg" block glow disabled={saving} onClick={() => void switchAccount()}>
            Switch account
          </GlassButton>
        ) : failure?.action === 'retry' ? (
          <GlassButton tone="go" size="lg" block glow onClick={retry}>
            Try again
          </GlassButton>
        ) : (
          preview &&
          !failure && (
            <GlassButton tone="go" size="lg" block glow disabled={saving} onClick={() => void claim()}>
              {saving ? 'Saving…' : 'Claim'}
            </GlassButton>
          )
        )}
      </footer>
    </>
  );
}

export const route: ScreenRoute = {
  path: '/s',
  element: <ScoreClaimRoute />,
  chrome: 'bare',
  auth: 'none',
};
