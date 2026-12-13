import { FocusContext, init, setFocus, useFocusable } from '@noriginmedia/norigin-spatial-navigation';
import { useEffect, type KeyboardEvent, type ReactNode } from 'react';

import { ZONE_EVENT } from './gamepad';

// Spatial focus for the menus (Norigin, MIT, 491 stars: Kevin's approved exception to the 1k rule). Arrow keys, real or
// synthesised by the gamepad poller, move focus between focusables; LB/RB jump between zones in page order.
let started = false;
export function initFocus(): void {
  if (started) return;
  started = true;
  document.documentElement.dataset.focusInput = 'pointer';
  window.addEventListener('keydown', () => setFocusInput('keyboard'), true);
  window.addEventListener('pointerdown', () => setFocusInput('pointer'), true);
  init({ shouldFocusDOMNode: true });
  window.addEventListener(ZONE_EVENT, (e) => {
    setFocusInput('keyboard');
    cycleZone((e as CustomEvent<'prev' | 'next'>).detail);
  });
}

function setFocusInput(input: 'keyboard' | 'pointer'): void {
  document.documentElement.dataset.focusInput = input;
}

export function FocusZone({
  id,
  children,
  className,
  domNavigation,
  focusable = true,
}: {
  id: string;
  children: ReactNode;
  className?: string;
  domNavigation?: 'horizontal' | 'vertical';
  focusable?: boolean;
}) {
  const { ref, focusKey } = useFocusable({ focusKey: id, focusable, trackChildren: true, saveLastFocusedChild: true });
  const move = (event: KeyboardEvent<HTMLDivElement>) => {
    if (!(event.target instanceof HTMLElement)) return;
    if (event.key === 'Enter' && event.target.matches('button, a[href]')) {
      // Keep the native activation available to the keyboard and the gamepad's Enter-to-click fallback.
      event.stopPropagation();
      return;
    }
    const horizontal = domNavigation === 'horizontal';
    const previous = horizontal ? 'ArrowLeft' : 'ArrowUp';
    const next = horizontal ? 'ArrowRight' : 'ArrowDown';
    if (event.key !== previous && event.key !== next) return;
    const controls = domControls(event.currentTarget);
    const current = controls.indexOf(event.target);
    if (current < 0) return;
    event.stopPropagation();
    if (event.defaultPrevented) return;
    event.preventDefault();
    const step = event.key === previous ? -1 : 1;
    controls[(current + step + controls.length) % controls.length]?.focus();
  };
  return (
    <FocusContext.Provider value={focusKey}>
      <div
        ref={ref}
        className={className}
        data-focus-zone={focusable ? id : undefined}
        tabIndex={-1}
        data-dom-navigation={domNavigation}
        onKeyDown={focusable && domNavigation ? move : undefined}
      >
        {children}
      </div>
    </FocusContext.Provider>
  );
}

// focus the zone's first focusable once it has mounted
export function useInitialFocus(id: string): void {
  useEffect(() => {
    if (started) setFocus(id);
  }, [id]);
}

function cycleZone(dir: 'prev' | 'next'): void {
  const scope = document.activeElement?.closest('[aria-modal="true"]') ?? document;
  const zones = [...scope.querySelectorAll<HTMLElement>('[data-focus-zone]')].filter(
    (zone) =>
      !zone.closest('[hidden], [inert]') &&
      (zone.checkVisibility?.() ?? true) &&
      (!zone.dataset.domNavigation || domControls(zone).length > 0),
  );
  if (zones.length === 0) return;
  const current = zones.findIndex((z) => z.contains(document.activeElement));
  const step = dir === 'next' ? 1 : -1;
  const index = current === -1 && dir === 'prev' ? zones.length - 1 : (current + step + zones.length) % zones.length;
  const next = zones[index]!;
  if (next.dataset.domNavigation) domControls(next)[0]?.focus();
  else setFocus(next.dataset.focusZone!);
}

function domControls(zone: HTMLElement): HTMLElement[] {
  return [...zone.querySelectorAll<HTMLElement>('button:not(:disabled), a[href]')].filter(
    (control) => control.getClientRects().length > 0 && !control.closest('[inert], [aria-hidden="true"]'),
  );
}

export { useFocusable };
