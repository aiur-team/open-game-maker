import { useEffect, useState } from 'react';

/** A short message, such as why nothing changed, that goes away by itself. */
export function useNotice() {
  const state = useState('');
  const [notice, setNotice] = state;
  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(''), 2400);
    return () => window.clearTimeout(timer);
  }, [notice, setNotice]);
  return state;
}
