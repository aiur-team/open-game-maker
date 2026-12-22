import type { KeyboardEvent } from 'react';

/**
 * The app's focus search cancels every arrow key at the window, so a slider would not step and a caret would not move.
 * An input keeps the arrows it uses. A controller's arrows are the app's own events: those step a slider already.
 */
export function keepInputKeys(event: KeyboardEvent<HTMLElement>) {
  const { key, nativeEvent, target } = event;
  if (!nativeEvent.isTrusted || !(target instanceof HTMLInputElement)) return;
  const sideways = key === 'ArrowLeft' || key === 'ArrowRight';
  const upOrDown = key === 'ArrowUp' || key === 'ArrowDown';
  if (sideways || (upOrDown && target.type === 'number')) event.stopPropagation();
}

/** Left and Right go to the button beside. The app's focus search would take the slider above, which is nearer. */
export function goAcross(event: KeyboardEvent<HTMLElement>) {
  const { key, target } = event;
  if (!(target instanceof HTMLElement)) return;
  const beside =
    key === 'ArrowLeft' ? target.previousElementSibling : key === 'ArrowRight' ? target.nextElementSibling : undefined;
  if (!(beside instanceof HTMLButtonElement) || beside.disabled) return;
  event.preventDefault();
  event.stopPropagation();
  beside.focus();
}
