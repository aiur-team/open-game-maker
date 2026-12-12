import type { KeyboardEvent } from 'react';

/** Keep tab focus in the menu and translate the app's pad arrow events to focus moves. */
export function moveMenuFocus(event: KeyboardEvent<HTMLElement>) {
  if (event.defaultPrevented) return;
  if (
    event.key === 'Enter' &&
    event.target instanceof HTMLElement &&
    event.target.matches('button:not(:disabled), a[href]')
  ) {
    // This menu uses native controls, so handle confirm before the app's spatial navigation listener.
    event.preventDefault();
    event.stopPropagation();
    if (!event.repeat) event.target.click();
    return;
  }
  const tab = event.key === 'Tab';
  const offset = tab
    ? event.shiftKey
      ? -1
      : 1
    : { ArrowUp: -1, ArrowLeft: -1, ArrowDown: 1, ArrowRight: 1 }[event.key];
  if (offset === undefined) return;
  const controls = Array.from(event.currentTarget.querySelectorAll<HTMLElement>('button:not(:disabled), a[href]'));
  if (!controls.length) return;
  const current = controls.findIndex((control) => control === document.activeElement);
  const next = controls[current + offset];
  if (tab && next) return;
  event.preventDefault();
  event.stopPropagation();
  (next ?? (offset < 0 ? controls.at(-1) : controls[0]))?.focus();
}
