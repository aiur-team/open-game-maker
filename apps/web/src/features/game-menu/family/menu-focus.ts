import type { KeyboardEvent } from 'react';

export function moveMenuFocus(event: KeyboardEvent<HTMLElement>, trapTab = false) {
  if (event.defaultPrevented) return;
  const forward = event.key === 'ArrowRight' || event.key === 'ArrowDown';
  const backward = event.key === 'ArrowLeft' || event.key === 'ArrowUp';
  const tab = trapTab && event.key === 'Tab';
  if (!forward && !backward && !tab) return;

  const controls = [
    ...event.currentTarget.querySelectorAll<HTMLElement>('button:not(:disabled, [aria-disabled="true"]), a[href]'),
  ].filter((control) => !control.closest('[hidden]'));
  const current = controls.findIndex((control) => control === document.activeElement);
  const step = forward || (tab && !event.shiftKey) ? 1 : -1;
  const next = current === -1 ? (step === 1 ? 0 : controls.length - 1) : current + step;
  if (!controls.length || (current === -1 && !tab) || (tab && current >= 0 && next >= 0 && next < controls.length))
    return;
  event.preventDefault();
  controls[(next + controls.length) % controls.length]?.focus();
}
