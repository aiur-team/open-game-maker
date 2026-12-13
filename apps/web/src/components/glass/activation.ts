import type { ButtonHTMLAttributes, KeyboardEvent, MouseEventHandler } from 'react';

/** ARIA-disabled controls stay focusable but must not activate or bubble a click. */
export function glassActivation(
  disabled: ButtonHTMLAttributes<HTMLButtonElement>['aria-disabled'],
  onClick?: MouseEventHandler<HTMLButtonElement>,
): MouseEventHandler<HTMLButtonElement> {
  return (event) => {
    if (disabled === true || disabled === 'true') {
      event.preventDefault();
      event.stopPropagation();
      return;
    }
    onClick?.(event);
  };
}

/** Activate a focused control before the app's spatial navigation consumes Enter. */
export function activateGlassOnEnter(event: KeyboardEvent): void {
  if (
    event.key !== 'Enter' ||
    event.defaultPrevented ||
    event.nativeEvent.isComposing ||
    event.altKey ||
    event.ctrlKey ||
    event.metaKey ||
    event.shiftKey
  )
    return;
  const control = event.target;
  if (!(control instanceof HTMLElement) || !control.matches('button:not(:disabled), a[href]')) return;
  event.preventDefault();
  event.stopPropagation();
  if (!event.repeat && control.getAttribute('aria-disabled') !== 'true') control.click();
}
