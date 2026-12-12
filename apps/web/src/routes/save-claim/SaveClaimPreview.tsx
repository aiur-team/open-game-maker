import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router';

import { GlassButton, GlassCover } from '../../components/glass';
import { saveSlotLabel } from '../../features/editor/hud/saves';
import { signOut } from '../../lib/api/auth';
import { usePlayLink } from '../play/api';
import { claimFailure, requestClaim, type Claim, type ClaimFailure, type ClaimResult } from './claim';
import { signInForSave, storePendingClaim, takePendingClaim } from './pending-claim';

type State =
  | { phase: 'loading' | 'saving' }
  | { phase: 'confirm'; pending: boolean }
  | { phase: 'done'; result: ClaimResult }
  | { phase: 'failed'; failure: ClaimFailure; preview: boolean };

const outcomeText = {
  applied: 'Save uploaded',
  pending: 'Save pending',
  already_imported: 'Save already imported',
};

export function SaveClaimPreview({ claim, onReset }: { claim: Claim; onReset: () => void }) {
  const navigate = useNavigate();
  const [request, setRequest] = useState({ preview: true });
  const [state, setState] = useState<State>({ phase: 'loading' });
  const [switchingAccount, setSwitchingAccount] = useState(false);
  const resultLink = useRef<HTMLAnchorElement>(null);
  const inFlight = state.phase === 'loading' || state.phase === 'saving';
  const hasPreview =
    state.phase === 'confirm' ||
    state.phase === 'saving' ||
    state.phase === 'done' ||
    (state.phase === 'failed' && !state.preview);
  const game = usePlayLink(hasPreview ? claim.gameId : '');

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    const { preview } = request;
    // Strict Mode can replay the effect before any request needs to leave the phone.
    queueMicrotask(() => {
      if (signal.aborted) return;
      void requestClaim(claim.payload, preview, signal).then(
        (result) => {
          if (signal.aborted) return;
          if (result?.status !== 'applied' && result?.status !== 'pending' && result?.status !== 'already_imported') {
            setState({
              phase: 'failed',
              failure: { message: 'This save could not be verified. Try SD or Wi-Fi sync.' },
              preview,
            });
            return;
          }
          setState(
            preview && result.status !== 'already_imported'
              ? { phase: 'confirm', pending: result.status === 'pending' }
              : { phase: 'done', result },
          );
        },
        (error: unknown) => {
          if (!signal.aborted) setState({ phase: 'failed', failure: claimFailure(error), preview });
        },
      );
    });
    return () => controller.abort();
  }, [claim, request]);

  useEffect(() => {
    if (state.phase === 'done') resultLink.current?.focus();
  }, [state.phase]);

  function send(preview: boolean) {
    setState({ phase: preview ? 'loading' : 'saving' });
    setRequest({ preview });
  }

  async function switchAccount() {
    const nonce = storePendingClaim(claim.payload);
    setSwitchingAccount(true);
    try {
      await signOut(signInForSave(nonce));
    } catch {
      if (nonce) takePendingClaim(nonce);
      setSwitchingAccount(false);
      setState({
        phase: 'failed',
        failure: { message: 'Could not sign out. Try again.', action: 'switch-account' },
        preview: true,
      });
    }
  }

  const pending =
    state.phase === 'done' &&
    (state.result.status === 'pending' ||
      (state.result.status === 'already_imported' && Boolean(state.result.importId)));
  const gamePath = `/g/${encodeURIComponent(claim.gameId)}`;
  const saves = pending || claim.slot !== 'auto';

  return (
    <>
      <div className="save-claim-body">
        {hasPreview && (
          <>
            {game.data?.coverUrl ? (
              <GlassCover className="save-claim-cover" title={game.data.title} image={game.data.coverUrl} />
            ) : (
              <strong>{game.data?.title ?? 'Handheld save'}</strong>
            )}
            <p>
              {saveSlotLabel(claim.slot)} · <time dateTime={claim.at}>{new Date(claim.at).toLocaleString()}</time>
            </p>
          </>
        )}
        {state.phase === 'loading' && <p role="status">Checking save…</p>}
        {state.phase === 'confirm' && (
          <p>{state.pending ? 'Upload this save as a pending copy?' : 'Upload this save to your account?'}</p>
        )}
        {state.phase === 'done' && (
          <div role="status">
            <strong>{outcomeText[state.result.status]}</strong>
            {pending && <p>Your cloud save is still in place. Open Saves to review this copy.</p>}
          </div>
        )}
        {state.phase === 'failed' && <p role="alert">{state.failure.message}</p>}
      </div>
      <footer>
        {(state.phase === 'confirm' || state.phase === 'saving') && (
          <GlassButton tone="go" size="lg" block disabled={inFlight} onClick={() => send(false)}>
            {inFlight ? 'Uploading…' : 'Confirm upload'}
          </GlassButton>
        )}
        {state.phase === 'done' && (
          <Link
            ref={resultLink}
            className="ogm-glass-button ogm-tone-glass ogm-size-lg ogm-block"
            to={saves ? `${gamePath}?hud=saves` : gamePath}
          >
            {saves ? 'Open Saves' : 'Play'}
          </Link>
        )}
        {state.phase === 'failed' && state.failure.action === 'sign-in' && (
          <GlassButton
            tone="go"
            size="lg"
            block
            onClick={() => void navigate(signInForSave(storePendingClaim(claim.payload), true), { replace: true })}
          >
            Sign in
          </GlassButton>
        )}
        {state.phase === 'failed' && state.failure.action === 'switch-account' && (
          <GlassButton tone="go" size="lg" block disabled={switchingAccount} onClick={() => void switchAccount()}>
            Switch account
          </GlassButton>
        )}
        {state.phase === 'failed' && (state.failure.action === 'retry' || state.failure.action === 'preview') && (
          <GlassButton
            tone="go"
            size="lg"
            block
            onClick={() => send(state.preview || state.failure.action === 'preview')}
          >
            Try again
          </GlassButton>
        )}
        {!inFlight && (
          <GlassButton size="lg" block disabled={switchingAccount} onClick={onReset}>
            Scan another save
          </GlassButton>
        )}
      </footer>
    </>
  );
}
