import type { KeyboardEvent as ReactKeyboardEvent } from 'react';

export function moveMenuFocus(event: KeyboardEvent | ReactKeyboardEvent<HTMLElement>, trapTab = false) {
  const menu = event.currentTarget;
  if (event.defaultPrevented || !(menu instanceof HTMLElement)) return;
  const forward = event.key === 'ArrowRight' || event.key === 'ArrowDown';
  const backward = event.key === 'ArrowLeft' || event.key === 'ArrowUp';
  // The global spatial navigator would cancel native activation and scrolling in these menus.
  if (event.key === 'Enter' || forward || backward) event.stopPropagation();
  if (event.altKey || event.ctrlKey || event.metaKey) return;
  const tab = trapTab && event.key === 'Tab';
  if (!forward && !backward && !tab) return;

  const buttonsAndLinks = 'button:not(:disabled, [aria-disabled="true"]), a[href]';
  const selector = tab ? `${buttonsAndLinks}, [tabindex="0"]:not(:disabled, [aria-disabled="true"])` : buttonsAndLinks;
  const controls = [...menu.querySelectorAll<HTMLElement>(selector)].filter((control) => !control.closest('[hidden]'));
  const current = controls.findIndex((control) => control === document.activeElement);
  const step = forward || (tab && !event.shiftKey) ? 1 : -1;
  const next = current === -1 ? (step === 1 ? 0 : controls.length - 1) : current + step;
  if (!controls.length || (current === -1 && !tab) || (tab && current >= 0 && next >= 0 && next < controls.length))
    return;
  event.preventDefault();
  controls[(next + controls.length) % controls.length]?.focus();
}
