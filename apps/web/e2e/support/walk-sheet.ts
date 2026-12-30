import type { Locator, Page } from '@playwright/test';

import { pressPad } from './test-pad';

/*
 * Walks an open sheet the way a player without a mouse does (#4961): with Tab, with Shift+Tab and with a controller's
 * d-pad. It returns what is wrong in words, one line for each fault, and nothing for a sheet that works.
 */

const DPAD = { up: 12, down: 13, left: 14, right: 15 } as const;
type Direction = keyof typeof DPAD;

type Control = {
  /** What a person would call it, numbered when the sheet has several of that name. It outlives a re-render. */
  name: string;
  /** Left and right are its own: they change a slider or a picker. */
  sideways: boolean;
  /** Its group is one Tab stop, and arrows go on inside it. */
  group?: string;
};
type Look = {
  controls: Control[];
  /** The control with the focus, or what else has it. */
  focus: { name: string; inside: boolean };
};

/** The sheet's visible, enabled controls and where the focus is. Runs in the page. */
function lookAt(sheet: Element, focusOn: string | undefined): Look {
  const CONTROLS =
    'button, a[href], input:not([type="hidden"]), select, textarea, summary, [contenteditable="true"], [tabindex]:not([tabindex^="-"])';
  const GROUPS = '[role="radiogroup"], [role="tablist"], [role="listbox"], [role="menu"], [role="toolbar"]';
  const hostOf = (node: Element) =>
    node.getRootNode() instanceof ShadowRoot ? (node.getRootNode() as ShadowRoot).host : null;
  const up = (element: Element, selector: string): Element | null => {
    for (let node: Element | null = element; node; node = hostOf(node)) {
      const found = node.closest(selector);
      if (found) return found;
    }
    return null;
  };
  const inSheet = (element: Element) => {
    for (let node: Element | null = element; node; node = hostOf(node)) if (sheet.contains(node)) return true;
    return false;
  };
  const say = (element: Element) => {
    const labels = element instanceof HTMLInputElement || element instanceof HTMLSelectElement ? element.labels : null;
    const words =
      element.getAttribute('aria-label') ||
      labels?.[0]?.textContent ||
      element.textContent ||
      element.getAttribute('placeholder') ||
      element.getAttribute('title') ||
      element.className.toString();
    const kind = element instanceof HTMLInputElement ? `input ${element.type}` : element.tagName.toLowerCase();
    return `${kind} "${words.trim().replace(/\s+/gu, ' ').slice(0, 60)}"`;
  };
  const found: HTMLElement[] = [];
  const collect = (root: ParentNode) => {
    for (const node of root.querySelectorAll('*')) {
      if (node instanceof HTMLElement && node.matches(CONTROLS)) found.push(node);
      if (node.shadowRoot) collect(node.shadowRoot);
    }
  };
  collect(sheet);
  const shown = found.filter(
    (element) =>
      !element.matches(':disabled') &&
      !up(element, '[hidden], [inert], [aria-hidden="true"], [aria-disabled="true"]') &&
      element.getClientRects().length > 0 &&
      element.checkVisibility({ visibilityProperty: true, opacityProperty: true }),
  );
  const seen = new Map<string, number>();
  const named = shown.map((element) => {
    const words = say(element);
    const count = (seen.get(words) ?? 0) + 1;
    seen.set(words, count);
    const radio = element instanceof HTMLInputElement && element.type === 'radio' && element.name;
    const group = element.closest(GROUPS);
    return {
      element,
      name: count > 1 ? `${words} (${count})` : words,
      sideways:
        element.matches('input[type="range"], select, [role="slider"], [role="combobox"]') ||
        (element instanceof HTMLInputElement && element.type === 'number'),
      ...(radio
        ? { group: `radio ${radio}` }
        : group && [...group.querySelectorAll('[tabindex="-1"]')].some((item) => item.matches(CONTROLS))
          ? { group: `group ${[...document.querySelectorAll(GROUPS)].indexOf(group)}` }
          : {}),
    };
  });
  if (focusOn !== undefined) named.find(({ name }) => name === focusOn)?.element.focus();
  let active = document.activeElement;
  while (active?.shadowRoot?.activeElement) active = active.shadowRoot.activeElement;
  const own = named.find(({ element }) => element === active);
  return {
    controls: named.map(({ element: _, ...control }) => control),
    focus: own
      ? { name: own.name, inside: true }
      : !active || active === document.body
        ? { name: 'nothing', inside: false }
        : { name: say(active), inside: inSheet(active) },
  };
}

type Options = {
  /** A panel beside the page, not over it: the focus may leave it, and Tab starts on its first control. */
  docked?: boolean;
};

export async function walkSheet(page: Page, sheet: Locator, { docked = false }: Options = {}): Promise<string[]> {
  const look = (focusOn?: string) => sheet.evaluate(lookAt, focusOn);
  const start = await look();
  if (!start.controls.length) return ['the sheet has no visible, enabled control'];
  const first = docked ? start.controls[0]!.name : start.focus.name;
  const last = docked ? start.controls.at(-1)!.name : start.focus.name;
  const faults: string[] = [];
  if (!docked && !start.focus.inside) faults.push(`opening: the focus is behind the sheet, on ${start.focus.name}`);
  const opening = start.focus.inside || docked ? first : start.controls[0]!.name;
  const context = { page, look, docked };
  return [
    ...faults,
    ...(await walkTab(context, 'Tab', opening)),
    ...(await walkTab(context, 'Shift+Tab', docked ? last : opening)),
    ...(await walkPad(context, opening)),
  ];
}

type Walk = { page: Page; look(focusOn?: string): Promise<Look>; docked: boolean };

const missed = (how: string, { controls }: Look, reached: Set<string>, grouped: boolean) => {
  const groups = new Set(controls.filter(({ name }) => reached.has(name)).map(({ group }) => group));
  return controls
    .filter(({ name, group }) => !reached.has(name) && !(grouped && group && groups.has(group)))
    .map(({ name }) => `${how} never reaches ${name}`);
};

/** Presses Tab until it is back where it began. */
async function walkTab({ page, look, docked }: Walk, key: 'Tab' | 'Shift+Tab', from: string): Promise<string[]> {
  let now = await look(from);
  const reached = new Set([now.focus.name]);
  const most = now.controls.length * 2 + 2;
  for (let press = 0; press < most; press += 1) {
    const before = now.focus.name;
    await page.keyboard.press(key);
    now = await look();
    const { name, inside } = now.focus;
    if (!inside) {
      if (docked) break;
      return [`${key} leaves the sheet from ${before} to ${name}`, ...missed(key, now, reached, true)];
    }
    if (name === before && now.controls.length > 1)
      return [`${key} can't leave ${name}`, ...missed(key, now, reached, true)];
    if (name === from) break;
    reached.add(name);
  }
  return missed(key, now, reached, true);
}

/** Tries every direction from every control the d-pad has reached, until it finds no new one. */
async function walkPad({ page, look, docked }: Walk, from: string): Promise<string[]> {
  const faults: string[] = [];
  const reached = new Set([from]);
  let now = await look(from);
  for (const name of reached) {
    let left = false;
    for (const direction of Object.keys(DPAD) as Direction[]) {
      if (now.focus.name !== name) now = await look(name);
      const control = now.controls.find((item) => item.name === name);
      // An earlier press took it off the sheet, as a picker does with what it shows.
      if (now.focus.name !== name) break;
      if (control?.sideways && (direction === 'left' || direction === 'right')) continue;
      await pressPad(page, DPAD[direction]);
      now = await look();
      if (now.focus.name !== name) left = true;
      if (now.focus.inside) reached.add(now.focus.name);
      else if (!docked) faults.push(`d-pad ${direction} leaves the sheet from ${name} to ${now.focus.name}`);
    }
    if (!left && now.controls.length > 1 && now.focus.name === name) faults.push(`d-pad can't leave ${name}`);
  }
  return [...faults, ...missed('d-pad', now, reached, false)];
}
