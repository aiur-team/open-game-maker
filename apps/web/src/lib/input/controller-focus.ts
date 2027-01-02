import { composedClosest, composedContains, openModals, queryControls } from './focus-dom';

const controls = 'a[href], button, input:not([type="hidden"]), select, textarea, [tabindex]';
const directions = new Set(['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight']);

/** A control that is off is passed over; one that only waits for its answer (aria-busy) takes the focus meanwhile. */
function available(element: HTMLElement): boolean {
  return (
    element.tabIndex >= 0 &&
    !element.matches(':disabled') &&
    !composedClosest(
      element,
      '[hidden], [inert], [aria-hidden="true"], [aria-disabled="true"]:not([aria-busy="true"])',
    ) &&
    element.getClientRects().length > 0 &&
    getComputedStyle(element).visibility !== 'hidden'
  );
}

type Box = Pick<DOMRect, 'left' | 'right' | 'top' | 'bottom'>;

const holds = (outer: Box, inner: Box) =>
  outer.left <= inner.left && outer.top <= inner.top && outer.right >= inner.right && outer.bottom >= inner.bottom;

/**
 * How far `to` lies from `from` in the pressed direction, measured between their edges, or undefined when it is not
 * ahead. `cone`: within 45° of straight ahead; a control overlapping the pressed one's row or column is straight ahead.
 */
export function stepTo(from: Box, to: Box, key: string): { score: number; cone: boolean; across: number } | undefined {
  const horizontal = key === 'ArrowLeft' || key === 'ArrowRight';
  const sign = key === 'ArrowLeft' || key === 'ArrowUp' ? -1 : 1;
  const [start, end, side, sideEnd] = horizontal
    ? (['left', 'right', 'top', 'bottom'] as const)
    : (['top', 'bottom', 'left', 'right'] as const);
  const middle = (box: Box, a: keyof Box, b: keyof Box) => (box[a] + box[b]) / 2;
  if ((middle(to, start, end) - middle(from, start, end)) * sign <= 0) return undefined;
  const gap = sign > 0 ? to[start] - from[end] : from[start] - to[end];
  // A control the pressed one sits on (a canvas behind a tool column) is as far as its middle; one inside it is near.
  const forward = gap >= 0 ? gap : holds(to, from) ? Math.abs(middle(to, start, end) - middle(from, start, end)) : 0;
  const sideways = Math.max(0, to[side] - from[sideEnd], from[side] - to[sideEnd]);
  return {
    score: forward + sideways * 2,
    cone: sideways <= forward,
    across: Math.abs(middle(to, side, sideEnd) - middle(from, side, sideEnd)),
  };
}

const ROW = 'li, tr, [role="row"], [role="listitem"], [data-task-card]';

/** The controls beside a list row's first one (their heights overlap); controls below it, as in a tool column, are not. */
function sideControls(candidates: Element[]): Set<Element> {
  const first = new Map<Element, DOMRect>();
  const side = new Set<Element>();
  for (const candidate of candidates) {
    const row = candidate.closest(ROW);
    if (!row) continue;
    const box = candidate.getBoundingClientRect();
    const lead = first.get(row);
    if (!lead) first.set(row, box);
    else if (box.top < lead.bottom && box.bottom > lead.top) side.add(candidate);
  }
  return side;
}

/** Runs a change that replaces the focused control, then focuses the first button of what opened in the container. */
export function focusInto(container: HTMLElement | null, opened: string, change: () => void) {
  change();
  requestAnimationFrame(() => {
    if (container?.contains(document.activeElement)) return;
    container?.querySelector<HTMLElement>(`${opened} button:not(:disabled)`)?.focus();
  });
}

const parentOf = (node: Element): Element | null => {
  const root = node.getRootNode();
  return node.parentElement ?? (root instanceof ShadowRoot ? root.host : null);
};

/** Whether there is more in an area than it shows, and it scrolls to it. */
function scrolls(node: Element, { overflowX, overflowY } = getComputedStyle(node)): boolean {
  const can = (overflow: string) => overflow === 'auto' || overflow === 'scroll';
  return (
    (can(overflowY) && node.scrollHeight > node.clientHeight) || (can(overflowX) && node.scrollWidth > node.clientWidth)
  );
}

/**
 * The header or bar a control sits in, when that stays put while the page scrolls under it. A control inside a scrolling
 * area is page content, even when that area itself is fixed, like a sheet over the page.
 */
function pinnedBar(element: Element): Element | undefined {
  for (let node: Element | null = element; node; node = parentOf(node)) {
    const style = getComputedStyle(node);
    if (style.position === 'fixed' || style.position === 'sticky') return node;
    if (scrolls(node, style)) return undefined;
  }
  return undefined;
}

/** Whether a list that the pressed control is not in has scrolled a control out of sight: its middle is cut off. */
function cutOff(element: Element, from: Element): boolean {
  const box = element.getBoundingClientRect();
  const [x, y] = [(box.left + box.right) / 2, (box.top + box.bottom) / 2];
  for (let node = parentOf(element); node && !composedContains(node, from); node = parentOf(node)) {
    if (!scrolls(node)) continue;
    const list = node.getBoundingClientRect();
    if (x < list.left || x > list.right || y < list.top || y > list.bottom) return true;
  }
  return false;
}

/**
 * Whether the panel with the pressed control lies over the middle of the canvas behind it, as the editor's drawer does
 * on a phone. What else lies there, a handle on the canvas, covers nothing.
 */
function underPanel(canvas: Element, from: Element): boolean {
  const [box, origin] = [canvas.getBoundingClientRect(), from.getBoundingClientRect()];
  if (!holds(box, origin) || composedContains(canvas, from)) return false;
  let top = document.elementFromPoint?.((box.left + box.right) / 2, (box.top + box.bottom) / 2) ?? null;
  while (top && !composedContains(top, from)) top = parentOf(top);
  return top !== null && !composedContains(top, canvas);
}

function overlap(one: Element, other: Element): boolean {
  const [a, b] = [one.getBoundingClientRect(), other.getBoundingClientRect()];
  return a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
}

/**
 * The control to move to: the nearest within the pressed direction's cone, else the nearest anywhere ahead. From the
 * scrolling page, its own controls come before a pinned header or bar, which would otherwise stand nearest and stop the
 * walk at the edge of the screen; the bars are reached once nothing of the page lies that way, and only straight ahead.
 * From a bar, its own controls come before what has scrolled under it. From outside a scrolling list, its rows that are
 * out of sight come after everything in sight; inside the list up and down go on to them. So does a canvas that the
 * pressed control's own panel covers.
 */
export function nearest<T extends Element>(from: Element, candidates: T[], key: string): T | undefined {
  const origin = from.getBoundingClientRect();
  const bar = pinnedBar(from);
  const side = sideControls(candidates);
  const vertical = key === 'ArrowUp' || key === 'ArrowDown';
  let best: { candidate: T; rank: number; score: number; across: number } | undefined;
  for (const candidate of candidates) {
    if (candidate === from) continue;
    // Up and down go from row to row: a row's side controls (Dismiss, Remove, Save) are reached sideways from the row.
    if (vertical && side.has(candidate)) continue;
    const step = stepTo(origin, candidate.getBoundingClientRect(), key);
    if (!step) continue;
    const home = bar ? composedContains(bar, candidate) || !overlap(bar, candidate) : !pinnedBar(candidate);
    // A bar off to the side is no step in the pressed direction: from the page, a bar counts only straight ahead.
    if (!bar && !home && !step.cone) continue;
    const inSight = !cutOff(candidate, from) && !underPanel(candidate, from);
    const rank = Number(inSight) * 4 + Number(step.cone) * 2 + Number(home);
    const better =
      !best ||
      rank > best.rank ||
      (rank === best.rank && (step.score < best.score || (step.score === best.score && step.across < best.across)));
    if (better) best = { candidate, rank, score: step.score, across: step.across };
  }
  return best?.candidate;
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
    /* A checkbox has no caret, so the arrows go on past it. */
    const editable = target.closest('input:not([type="checkbox"]), textarea, select, [contenteditable="true"]');
    if (editable && event.isTrusted) {
      /* The spatial navigation on the window would take the key from the caret or the slider. */
      event.stopPropagation();
      return;
    }
    if (target.matches('[role="combobox"], [role="listbox"]') || (sideways && target.matches('[role="slider"]')))
      return;

    const modal = openModals().at(-1) ?? target.closest<HTMLElement>('[aria-modal="true"], dialog[open]');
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
    const best = nearest(target, candidates, event.key);
    if (!best && scope === document) return;
    event.preventDefault();
    event.stopPropagation();
    best?.focus();
  }

  document.addEventListener('keydown', onKeyDown);
  return () => document.removeEventListener('keydown', onKeyDown);
}
