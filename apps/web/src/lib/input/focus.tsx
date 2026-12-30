import { FocusContext, init, setFocus, setKeyMap, useFocusable } from '@noriginmedia/norigin-spatial-navigation';
import { useEffect, type FocusEvent, type KeyboardEvent, type ReactNode } from 'react';

import { ZONE_EVENT } from './gamepad';
import { installControllerFocus } from './controller-focus';

// Spatial focus for the menus (Norigin, MIT, 491 stars: Kevin's approved exception to the 1k rule). Arrow keys, real or
// synthesised by the gamepad poller, move focus between focusables; LB/RB jump between zones in page order.
let started = false;
export function initFocus(): void {
  if (started) return;
  started = true;
  document.documentElement.dataset.focusInput = 'pointer';
  window.addEventListener('keydown', (event) => setFocusInput(event.isTrusted ? 'keyboard' : 'gamepad'), true);
  window.addEventListener('pointerdown', () => setFocusInput('pointer'), true);
  installControllerFocus();
  init({ shouldFocusDOMNode: true });
  // Spatial navigation moves focus. Native controls and the gamepad bridge handle Enter.
  setKeyMap({ enter: [] });
  window.addEventListener(ZONE_EVENT, (e) => cycleZone((e as CustomEvent<'prev' | 'next'>).detail));
}

function setFocusInput(input: 'keyboard' | 'gamepad' | 'pointer'): void {
  document.documentElement.dataset.focusInput = input;
}

// Standalone buttons use native Enter activation instead of the spatial navigation handler.
export function preserveButtonEnter(event: KeyboardEvent): void {
  if (event.key === 'Enter' && event.target instanceof HTMLButtonElement) event.stopPropagation();
}

export function FocusZone({
  id,
  children,
  className,
  boundary,
  focusable = true,
}: {
  id: string;
  children: ReactNode;
  className?: string;
  boundary?: boolean;
  focusable?: boolean;
}) {
  const { ref, focusKey } = useFocusable({
    focusKey: id,
    focusable,
    trackChildren: true,
    saveLastFocusedChild: true,
    isFocusBoundary: boundary,
  });
  return (
    <FocusContext.Provider value={focusKey}>
      <div ref={ref} className={className} data-focus-zone={focusable ? id : undefined} tabIndex={-1}>
        {children}
      </div>
    </FocusContext.Provider>
  );
}

/** The shoulder buttons focus a whole nav, which has no box of its own to steer from: its first control takes over. */
export function focusFirstControl({ target }: FocusEvent<HTMLElement>) {
  if (target.matches('[data-focus-zone]'))
    target.querySelector<HTMLElement>('a[href], button:not(:disabled), input:not(:disabled)')?.focus();
}

// focus the zone's first focusable once it has mounted
export function useInitialFocus(id: string): void {
  useEffect(() => {
    if (started) setFocus(id);
  }, [id]);
}

/** A stylesheet can take a zone off the screen too. One without a box of its own shows as its content does. */
const shown = (zone: HTMLElement) =>
  [zone, zone.firstElementChild].some((element) => element?.checkVisibility?.({ visibilityProperty: true }) !== false);

function cycleZone(dir: 'prev' | 'next'): void {
  const active = document.activeElement;
  const scope = active?.closest('[aria-modal="true"]') ?? document;
  const here = active?.closest('[data-focus-zone]');
  const zones = [...scope.querySelectorAll<HTMLElement>('[data-focus-zone]')].filter(
    // A zone around the current one would hand the focus straight back to it.
    (zone) => !zone.closest('[hidden], [inert]') && (zone === here || (shown(zone) && !zone.contains(active))),
  );
  if (zones.length === 0) return;
  const current = zones.findIndex((z) => z.contains(active));
  const step = dir === 'next' ? 1 : -1;
  const next = zones[(current + step + zones.length) % zones.length]!;
  setFocus(next.dataset.focusZone!);
}

export { useFocusable };
