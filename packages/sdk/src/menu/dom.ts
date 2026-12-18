import type { MenuItem } from './index.js';
import type { MenuRenderer } from './renderer.js';

const ITEMS =
  'button:not([disabled]), a[href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"]), [data-gm-menu-item]';
const FOCUS_ATTR = 'data-gm-focus';

function visible(element: HTMLElement): boolean {
  return !element.closest('[hidden], [inert]') && (element.checkVisibility?.() ?? true);
}

function center(element: HTMLElement) {
  const rect = element.getBoundingClientRect();
  return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2, empty: rect.width === 0 && rect.height === 0 };
}

function show(element: HTMLElement | undefined): void {
  if (!element) return;
  element.setAttribute(FOCUS_ATTR, '');
  // An unfocused game frame must not pull focus away from the host page.
  if (element.ownerDocument.hasFocus()) element.focus({ preventScroll: true });
}

function hide(element: HTMLElement): void {
  element.removeAttribute(FOCUS_ATTR);
}

export function createDomRenderer(
  root: HTMLElement,
  coveredByCanvas: () => boolean,
  onTap?: (element: HTMLElement) => void,
): MenuRenderer<HTMLElement> {
  const blockCoveredControl = (event: MouseEvent | KeyboardEvent) => {
    if (!coveredByCanvas() || !(event.target instanceof Element)) return;
    if (event instanceof KeyboardEvent && (event.code === 'Tab' || event.code === 'Escape')) return;
    const item = event.target.closest(ITEMS);
    if (!item || item === root || !root.contains(item)) return;
    event.preventDefault();
    event.stopImmediatePropagation();
  };
  root.addEventListener('click', blockCoveredControl, true);
  root.addEventListener('keydown', blockCoveredControl, true);
  const tap = (event: MouseEvent) => {
    const item = event.target instanceof Element ? event.target.closest<HTMLElement>(ITEMS) : null;
    if (item && item !== root && root.contains(item)) onTap?.(item);
  };
  root.addEventListener('click', tap, true);
  return {
    dom: true,
    items: () => [...root.querySelectorAll<HTMLElement>(ITEMS)].filter(visible),
    primary: () => root.querySelector<HTMLElement>('[data-gm-primary]') ?? undefined,
    center,
    activate: (element) => element.click(),
    show,
    hide,
    dispose() {
      root.removeEventListener('click', blockCoveredControl, true);
      root.removeEventListener('keydown', blockCoveredControl, true);
      root.removeEventListener('click', tap, true);
    },
  };
}

export function createDomItemsRenderer(
  root: HTMLElement,
  items: readonly MenuItem[],
  onFocus: (item: MenuItem) => void,
  title?: string,
): MenuRenderer<MenuItem> {
  const doc = root.ownerDocument;
  const container = doc.createElement('div');
  if (title) {
    const heading = doc.createElement('h2');
    heading.textContent = title;
    container.append(heading);
  }
  const buttons = new Map<MenuItem, HTMLButtonElement>();
  for (const item of items) {
    const row = doc.createElement('div');
    const button = doc.createElement('button');
    button.type = 'button';
    button.textContent = item.label;
    button.disabled = item.disabled ?? false;
    button.toggleAttribute('data-gm-primary', item.primary ?? false);
    button.addEventListener('focus', () => {
      if (!container.hidden) onFocus(item);
    });
    button.addEventListener('click', () => {
      if (container.hidden) return;
      onFocus(item);
      if (!container.hidden) item.onSelect();
    });
    buttons.set(item, button);
    row.append(button);
    container.append(row);
  }
  root.append(container);

  const selectable = () =>
    [...buttons].filter(([, button]) => !button.disabled && visible(button)).map(([item]) => item);

  return {
    dom: true,
    items: selectable,
    primary: (available) => available.find((item) => item.primary),
    canFocus: (item) => buttons.get(item)?.disabled === false,
    center: (item) => center(buttons.get(item)!.parentElement!),
    activate: (item) => buttons.get(item)!.click(),
    show: (item) => show(item && buttons.get(item)),
    hide: (item) => hide(buttons.get(item)!),
    setVisible(visible) {
      container.hidden = !visible;
      container.toggleAttribute('inert', !visible);
    },
    dispose: () => container.remove(),
  };
}

let defaultStyle: HTMLStyleElement | undefined;

export function installDomFocusStyle(): void {
  if (defaultStyle) return;
  defaultStyle = document.createElement('style');
  defaultStyle.dataset.gmMenu = '';
  // Zero specificity: a focus rule in the game's UI kit replaces it.
  defaultStyle.textContent = `:where([${FOCUS_ATTR}]){outline:3px solid currentColor;outline-offset:3px}`;
  document.head.append(defaultStyle);
}
