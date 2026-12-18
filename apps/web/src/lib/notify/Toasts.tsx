import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router';

import { Icon } from '../../components/Icon';
import { GlassOrb, GlassToast } from '../../components/glass';
import { activateGlassOnEnter } from '../../components/glass/activation';
import { api, ApiError } from '../api/client';

import { acknowledgeReportNotice, dismissToast, notifyState, useNotify, type Toast } from './slice';
import './toasts.css';

const SHOW_MS = 6000;

export function Toasts({ playActions = true }: { playActions?: boolean }) {
  const toasts = useNotify((s) => s.toasts);
  return (
    <>
      <div className="notify-announcements" role="status" aria-atomic={false} aria-relevant="additions">
        {toasts.map(({ id, text }) => (
          <span key={id}>{text}</span>
        ))}
      </div>
      <div className="notify-stack">
        {toasts.map((t) => (
          <ToastLine key={t.id} toast={t} playActions={playActions} />
        ))}
      </div>
    </>
  );
}

function ToastLine({ toast, playActions }: { toast: Toast; playActions: boolean }) {
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  const play = playActions ? toast.play : undefined;
  useEffect(() => {
    if (toast.report) return;
    if (play && (hovered || focused)) return;
    const timer = setTimeout(() => dismissToast(toast.id), SHOW_MS);
    return () => clearTimeout(timer);
  }, [toast.id, toast.report, play, hovered, focused]);
  if (toast.report) return <ReportNotice toast={toast} />;
  return play ? (
    <GlassToast
      announce={false}
      className="notify-playable"
      icon={<Icon name="toastReady" />}
      action={<PlayToastAction play={play} toastId={toast.id} />}
      onPointerEnter={() => setHovered(true)}
      onPointerLeave={() => setHovered(false)}
      onFocus={() => setFocused(true)}
      onBlur={() => setFocused(false)}
    >
      {toast.text}
    </GlassToast>
  ) : (
    <GlassToast announce={false}>{toast.text}</GlassToast>
  );
}

function ReportNotice({ toast }: { toast: Toast }) {
  const navigate = useNavigate();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const [game, setGame] = useState<{ gameId: string; gameTitle: string; gameSlug: string | null }>();
  const reportId = toast.report?.reportId;
  const [contextStatus, setContextStatus] = useState<'loading' | 'ready' | 'unavailable' | 'error'>(
    reportId ? 'loading' : 'unavailable',
  );
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!reportId) return;
    const controller = new AbortController();
    void api<{ gameId: string; gameTitle: string; gameSlug: string | null }>(
      `/reports/${encodeURIComponent(reportId)}?context=1`,
      { signal: controller.signal, maxResponseBytes: 4096 },
    )
      .then((value) => {
        if (!controller.signal.aborted) {
          setGame(value);
          setContextStatus('ready');
        }
      })
      .catch((failure: unknown) => {
        if (!controller.signal.aborted)
          setContextStatus(
            failure instanceof ApiError && [403, 404].includes(failure.status) ? 'unavailable' : 'error',
          );
      });
    return () => controller.abort();
  }, [reportId, attempt]);
  const acknowledge = async (open: boolean) => {
    if (!toast.report || busy || (open && contextStatus === 'loading')) return;
    if (open && contextStatus === 'error') {
      setContextStatus('loading');
      setAttempt((value) => value + 1);
      return;
    }
    const owner = notifyState().updateOwner;
    setBusy(true);
    setError(false);
    if (open) void navigate(game ? `/play/${encodeURIComponent(game.gameSlug ?? game.gameId)}` : '/all');
    try {
      await api(`/notifications/${encodeURIComponent(toast.report.noticeId)}/read`, { method: 'POST' });
      acknowledgeReportNotice(toast.report.noticeId, toast.id, owner);
    } catch {
      if (notifyState().updateOwner === owner) {
        setError(true);
        setBusy(false);
      }
    }
  };
  return (
    <GlassToast
      announce={false}
      material="canvas"
      className="notify-playable"
      action={
        <div className="report-notice-actions">
          <GlassOrb
            size="sm"
            material="canvas"
            aria-label={
              game ? `Open ${game.gameTitle}` : contextStatus === 'error' ? 'Retry opening game' : 'Open games'
            }
            disabled={busy || contextStatus === 'loading'}
            onClick={() => void acknowledge(true)}
          >
            <Icon name="canvasGames" size={18} />
          </GlassOrb>
          <GlassOrb
            size="sm"
            material="canvas"
            aria-label="Dismiss notification"
            disabled={busy}
            onClick={() => void acknowledge(false)}
          >
            <Icon name="canvasClose" size={18} />
          </GlassOrb>
        </div>
      }
    >
      {toast.text}
      {game && (
        <>
          <br />
          <strong>{game.gameTitle}</strong>
        </>
      )}
      {contextStatus === 'error' && (
        <>
          <br />
          <strong role="alert">Could not load game. Try again.</strong>
        </>
      )}
      {error && <span role="alert"> Could not dismiss. Try again.</span>}
    </GlassToast>
  );
}

function PlayToastAction({ play, toastId }: { play: NonNullable<Toast['play']>; toastId: number }) {
  const navigate = useNavigate();
  return (
    <GlassOrb
      tone="go"
      aria-label={`Play ${play.title}`}
      onKeyDown={activateGlassOnEnter}
      onClick={() => {
        dismissToast(toastId);
        void navigate(`/play/${encodeURIComponent(play.gameId)}`);
      }}
    >
      <Icon name="toastPlay" />
    </GlassOrb>
  );
}
