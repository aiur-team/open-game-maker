import { useSyncExternalStore } from 'react';

const wideViewport = '(min-width: 1000px)';
const isActivityDesktop = () => window.matchMedia?.(wideViewport).matches ?? false;
const watchDesktop = (onChange: () => void) => {
  const media = window.matchMedia?.(wideViewport);
  media?.addEventListener?.('change', onChange);
  return () => media?.removeEventListener?.('change', onChange);
};

export function useActivityDesktop() {
  return useSyncExternalStore(watchDesktop, isActivityDesktop, () => false);
}
