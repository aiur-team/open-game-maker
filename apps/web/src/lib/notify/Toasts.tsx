import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router';

import { Icon } from '../../components/Icon';
import { GlassButton, GlassOrb, GlassToast } from '../../components/glass';
import { activateGlassOnEnter } from '../../components/glass/activation';

import { dismissToast, useNotify, type Toast } from './slice';
import './toasts.css';

const SHOW_MS = 6000;

export function Toasts({ playActions = true }: { playActions?: boolean }) {
  const all = useNotify((s) => s.toasts);
  const toasts = playActions ? all : all.filter(({ about }) => !about);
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
    if (toast.stays || (play && (hovered || focused))) return;
    const timer = setTimeout(() => dismissToast(toast.id), SHOW_MS);
    return () => clearTimeout(timer);
  }, [toast.id, toast.stays, play, hovered, focused]);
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
  ) : toast.choices ? (
    <GlassToast
      announce={false}
      className="notify-stays notify-choices"
      action={toast.choices.map((choice) =>
        choice.open ? (
          <OpenChoice key={choice.label} label={choice.label} open={choice.open} toastId={toast.id} />
        ) : (
          <GlassButton
            key={choice.label}
            size="sm"
            onClick={() => {
              dismissToast(toast.id);
              choice.choose();
            }}
          >
            {choice.label}
          </GlassButton>
        ),
      )}
    >
      {toast.text}
    </GlassToast>
  ) : (
    <GlassToast announce={false} className={toast.stays ? 'notify-stays' : undefined}>
      {toast.text}
    </GlassToast>
  );
}

function OpenChoice({
  label,
  open,
  toastId,
}: {
  label: string;
  open: { to: string; state: Record<string, string> };
  toastId: number;
}) {
  const navigate = useNavigate();
  return (
    <GlassButton
      size="sm"
      onClick={() => {
        dismissToast(toastId);
        void navigate(open.to, { state: open.state });
      }}
    >
      {label}
    </GlassButton>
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
