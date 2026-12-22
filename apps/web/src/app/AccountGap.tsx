import { useEffect, useEffectEvent, useReducer, useRef, useState, type ReactNode } from 'react';

import { GlassButton, GlassPane } from '../components/glass/Glass';
import { useSession } from '../lib/api/session';
import { awakeTimeout } from '../lib/awake';

/** The pause before each next question. The last one repeats. */
const WAITS_MS = [1_000, 2_000, 4_000, 8_000, 15_000];

/** How long a page stays empty while the first question is open. */
const SILENCE_MS = 5_000;

/**
 * Whether the server has not said who is signed in. A lost connection, a server error or a restarting server says
 * nothing about the account: only an empty session or a 401 means that nobody is signed in.
 */
export function sessionUnanswered({
  data,
  error,
  isPending,
}: Pick<ReturnType<typeof useSession>, 'data' | 'error' | 'isPending'>): boolean {
  return !data && (isPending || (Boolean(error) && error?.status !== 401));
}

/**
 * Holds a screen back until the server has said who is signed in, so that a gap never looks like a sign-out (#3887).
 * The address stays, so the person ends up where they wanted to go. Once there was an answer, a later question without
 * one changes nothing.
 */
export function SessionGate({ children }: { children: ReactNode }) {
  const session = useSession();
  const answered = useRef(false);
  const unanswered = sessionUnanswered(session);
  if (!unanswered) answered.current = true;
  const gap = useGap(unanswered && !answered.current, session.isPending);
  const silence = useSilence(session.isPending && !answered.current);
  return gap || silence ? <AccountGap ask={session.refetch} /> : children;
}

/** Whether a question has been open for so long that the page can't stay empty. */
export function useSilence(open: boolean): boolean {
  const [long, setLong] = useState(false);
  useEffect(() => {
    if (!open) return;
    const timer = window.setTimeout(() => setLong(true), SILENCE_MS);
    return () => window.clearTimeout(timer);
  }, [open]);
  return open && long;
}

/** `missing` as it was when the last question ended, so the message does not blink while the next one is on its way. */
export function useGap(missing: boolean, asking: boolean): boolean {
  const last = useRef(false);
  if (!asking) last.current = missing;
  return last.current;
}

/** Says that the account did not load. Asks again by itself: soon, then more slowly, and at once when someone is back. */
export function AccountGap({ ask }: { ask: () => Promise<unknown> }) {
  const [round, askNow] = useReducer((count: number) => count + 1, 0);
  // As it was when the last question ended, so the line stays the same while the next one is on its way.
  const [offline, setOffline] = useState(!navigator.onLine);
  const question = useEffectEvent(ask);

  useEffect(() => {
    let over = false;
    let cancel = () => {};
    const askAndGoOn = async (step: number) => {
      await question();
      if (over) return;
      setOffline(!navigator.onLine);
      askAfterWait(step);
    };
    const askAfterWait = (step: number) => {
      cancel = awakeTimeout(() => void askAndGoOn(step + 1), WAITS_MS[Math.min(step, WAITS_MS.length - 1)]!);
    };
    // The first question has just failed or is still open, so the next one waits. The button and coming back do not.
    if (round === 0) askAfterWait(0);
    else void askAndGoOn(0);
    return () => {
      over = true;
      cancel();
    };
  }, [round]);

  useEffect(() => {
    const back = () => {
      if (!document.hidden) askNow();
    };
    window.addEventListener('online', back);
    document.addEventListener('visibilitychange', back);
    return () => {
      window.removeEventListener('online', back);
      document.removeEventListener('visibilitychange', back);
    };
  }, []);

  return (
    <main className="auth-screen signin-screen">
      <GlassPane strong className="auth-card signin-form" role="alert">
        <p className="auth-refusal">{offline ? 'No internet connection.' : 'Could not load your account.'}</p>
        <GlassButton tone="go" size="lg" block onClick={askNow}>
          Try again
        </GlassButton>
      </GlassPane>
    </main>
  );
}
