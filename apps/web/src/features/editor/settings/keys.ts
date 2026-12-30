import type { KeyboardEvent } from 'react';

/** Controls whose middles lie this near to one another, in pixels, stand in one row. */
const SAME_ROW = 12;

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

/**
 * The keys of a settings list. Up and Down go to the next row, in this `.set` or the ones beside it: the app's focus
 * search would take what lies nearer to a wide row, such as the game.
 */
export function listKeys(event: KeyboardEvent<HTMLElement>) {
  keepInputKeys(event);
  if (!event.isPropagationStopped()) goThrough(event);
}

function goThrough(event: KeyboardEvent<HTMLElement>) {
  const { key, nativeEvent, currentTarget, target } = event;
  if ((key !== 'ArrowUp' && key !== 'ArrowDown') || !(target instanceof HTMLElement)) return;
  if (nativeEvent.isTrusted && target.matches('input, select, textarea')) return;
  const middle = (element: HTMLElement) => {
    const { left, top, width, height } = element.getBoundingClientRect();
    return { x: left + width / 2, y: top + height / 2 };
  };
  const from = middle(target);
  const controls = ['button', 'input', 'select', 'textarea', 'a[href]'].map((control) => `:scope > .set ${control}`);
  const ahead = [...(currentTarget.parentElement?.querySelectorAll<HTMLElement>(controls.join()) ?? [])]
    .filter((element) => !element.matches(':disabled') && element.tabIndex >= 0 && element.getClientRects().length > 0)
    .map((element) => ({ element, ...middle(element) }))
    .map(({ element, x, y }) => ({ element, x, y, far: key === 'ArrowDown' ? y - from.y : from.y - y }))
    .filter(({ far }) => far > SAME_ROW);
  const near = Math.min(...ahead.map(({ far }) => far));
  const [next] = ahead
    .filter(({ far }) => far - near <= SAME_ROW)
    .sort((one, other) => Math.abs(one.x - from.x) - Math.abs(other.x - from.x));
  if (!next) return;
  event.preventDefault();
  event.stopPropagation();
  next.element.focus();
}
