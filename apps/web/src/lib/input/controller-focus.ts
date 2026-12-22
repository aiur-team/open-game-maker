import { composedClosest, composedContains, queryControls } from './focus-dom';

const controls = 'a[href], button, input:not([type="hidden"]), select, textarea, [tabindex]';
const directions = new Set(['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight']);

function available(element: HTMLElement): boolean {
  return (
    element.tabIndex >= 0 &&
    !element.matches(':disabled') &&
    !composedClosest(element, '[hidden], [inert], [aria-hidden="true"], [aria-disabled="true"]') &&
    element.getClientRects().length > 0 &&
    getComputedStyle(element).visibility !== 'hidden'
  );
}

/** Supply spatial focus where a screen has no more specific arrow-key handler. */
export function installControllerFocus(): () => void {
  function onKeyDown(event: KeyboardEvent) {
    if (
      event.defaultPrevented ||
      event.isComposing ||
      event.altKey ||
      event.ctrlKey ||
      event.metaKey ||
      !directions.has(event.key) ||
      !(event.composedPath()[0] instanceof HTMLElement)
    )
      return;

    const target = event.composedPath()[0] as HTMLElement;
    const sideways = event.key === 'ArrowLeft' || event.key === 'ArrowRight';
    if (!event.isTrusted && sideways && target instanceof HTMLSelectElement && !target.disabled) {
      const options = [...target.options].filter((option) => !option.disabled && !option.closest('optgroup:disabled'));
      const index = options.findIndex((option) => option.selected);
      const next = options[index + (event.key === 'ArrowRight' ? 1 : -1)];
      if (next) {
        target.value = next.value;
        target.dispatchEvent(new Event('change', { bubbles: true }));
      }
      event.preventDefault();
      event.stopPropagation();
      return;
    }
    if (
      !event.isTrusted &&
      sideways &&
      target instanceof HTMLInputElement &&
      target.type === 'range' &&
      !target.disabled
    ) {
      const min = target.min === '' ? 0 : Number(target.min);
      const max = target.max === '' ? 100 : Number(target.max);
      const step = target.step === 'any' ? (max - min) / 100 : Number(target.step || 1);
      const next = Math.max(min, Math.min(max, target.valueAsNumber + (event.key === 'ArrowRight' ? step : -step)));
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(target, String(next));
      target.dispatchEvent(new Event('input', { bubbles: true }));
      event.preventDefault();
      event.stopPropagation();
      return;
    }
    const editable = target.closest('input, textarea, select, [contenteditable="true"]');
    if (editable && event.isTrusted) {
      /* The spatial navigation on the window would take the key from the caret or the slider. */
      event.stopPropagation();
      return;
    }
    if (target.matches('[role="combobox"], [role="listbox"]') || (sideways && target.matches('[role="slider"]')))
      return;

    const openModals = [...document.querySelectorAll<HTMLElement>('[aria-modal="true"], dialog[open]')].filter(
      (element) => !element.closest('[hidden], [inert], [aria-hidden="true"]') && element.getClientRects().length > 0,
    );
    const modal = openModals.at(-1) ?? target.closest<HTMLElement>('[aria-modal="true"], dialog[open]');
    if (target instanceof HTMLIFrameElement && !modal) {
      event.stopPropagation();
      return;
    }
    const scope: ParentNode = modal ?? composedClosest(target, '[data-controller-focus-scope]') ?? document;
    const candidates = queryControls(scope, controls).filter(available);
    if (!candidates.length) return;
    if (target === document.body || (modal && !composedContains(modal, target))) {
      event.preventDefault();
      event.stopPropagation();
      candidates[0]?.focus();
      return;
    }
    const current = target.getBoundingClientRect();
    const horizontal = event.key === 'ArrowLeft' || event.key === 'ArrowRight';
    const sign = event.key === 'ArrowLeft' || event.key === 'ArrowUp' ? -1 : 1;
    const originX = current.left + current.width / 2;
    const originY = current.top + current.height / 2;
    let best: HTMLElement | undefined;
    let bestScore = Infinity;
    for (const candidate of candidates) {
      if (candidate === target) continue;
      const rect = candidate.getBoundingClientRect();
      const dx = rect.left + rect.width / 2 - originX;
      const dy = rect.top + rect.height / 2 - originY;
      const forward = (horizontal ? dx : dy) * sign;
      if (forward <= 0) continue;
      const score = forward + Math.abs(horizontal ? dy : dx) * 2;
      if (score < bestScore) {
        best = candidate;
        bestScore = score;
      }
    }
    if (!best && scope === document) return;
    event.preventDefault();
    event.stopPropagation();
    best?.focus();
  }

  document.addEventListener('keydown', onKeyDown);
  return () => document.removeEventListener('keydown', onKeyDown);
}
