import { useEffect, useState } from 'react';

/** Whole seconds until a time on the room's clock, which is `offsetMs` ahead of this page's. Never below 0. */
export function useSecondsLeft(until = 0, offsetMs = 0): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!until) return;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 100);
    return () => clearInterval(timer);
  }, [until]);
  return Math.max(0, Math.ceil((until - (now + offsetMs)) / 1_000));
}
