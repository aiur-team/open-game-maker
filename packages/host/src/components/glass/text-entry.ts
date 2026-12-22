import { TEXT_ENTRY_COLUMNS, type TextEntryCell } from '../../text-entry.js';
import { TEXT_ENTRY_CSS } from './text-entry-style.js';

type ConfirmPosition = 'east' | 'south';

const FACE_POINTS = [
  [12, 4.6],
  [19.4, 12],
  [12, 19.4],
  [4.6, 12],
];
const DELETE_ICON =
  '<svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 5h11v14H9l-6-7z"/><path d="M12 9.5l5 5M17 9.5l-5 5"/></svg>';
const DONE_ICON =
  '<svg viewBox="0 0 24 24" width="26" height="26" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>';
const SPACE_ICON =
  '<svg viewBox="0 0 24 24" width="30" height="24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 10v5h18v-5"/></svg>';
const SHIFT_ICON =
  '<svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 4l8 8.5h-4.5V20h-7v-7.5H4z"/></svg>';
const START_ICON =
  '<svg viewBox="0 0 30 24" width="32" height="26" aria-hidden="true"><rect x="2" y="7" width="26" height="10" rx="5" fill="currentColor"/><path class="ogm-text-entry-start-line" d="M11 12h8" stroke-width="2" stroke-linecap="round"/></svg>';

function faceIcon(position: ConfirmPosition): string {
  const lit = position === 'east' ? 1 : 2;
  const circles = FACE_POINTS.map(
    ([x, y], index) =>
      `<circle cx="${x}" cy="${y}" r="3.4" fill="${index === lit ? 'var(--te-ink)' : 'none'}" stroke="currentColor" stroke-width="1.6"/>`,
  );
  return `<svg viewBox="0 0 24 24" width="26" height="26" aria-hidden="true">${circles.join('')}</svg>`;
}

export function createGlassTextEntry(
  document: Document,
  options: {
    title: string;
    cells: readonly TextEntryCell[];
    maxLength: number;
    confirm: ConfirmPosition;
    onSelect(index: number): void;
  },
) {
  const stylesheetId = 'ogm-handheld-text-entry-style';
  if (!document.getElementById(stylesheetId)) {
    const style = document.createElement('style');
    style.id = stylesheetId;
    style.textContent = TEXT_ENTRY_CSS;
    document.head.append(style);
  }

  function element<K extends keyof HTMLElementTagNameMap>(tag: K, className: string): HTMLElementTagNameMap[K] {
    const item = document.createElement(tag);
    item.className = className;
    return item;
  }

  const root = element('dialog', 'ogm-handheld-text-entry');
  root.setAttribute('data-gm-text-entry', '');
  root.setAttribute('aria-label', options.title);
  root.setAttribute('aria-modal', 'true');
  root.style.setProperty('--te-columns', String(TEXT_ENTRY_COLUMNS));
  root.style.setProperty('--te-slots', String(options.maxLength));

  const glows = element('div', 'ogm-text-entry-glows');
  glows.setAttribute('aria-hidden', 'true');
  for (let index = 0; index < 4; index += 1) glows.append(document.createElement('i'));

  const title = element('h2', 'ogm-text-entry-title');
  title.textContent = options.title;

  const body = element('div', 'ogm-text-entry-body');
  const content = element('div', 'ogm-text-entry-content');
  const slots = element('div', 'ogm-text-entry-slots');
  slots.setAttribute('aria-hidden', 'true');
  const slotViews = Array.from({ length: options.maxLength }, () => element('span', 'ogm-text-entry-slot'));
  slots.append(...slotViews);

  const status = element('div', 'ogm-text-entry-status');
  status.setAttribute('role', 'status');
  status.setAttribute('aria-atomic', 'true');

  const grid = element('div', 'ogm-text-entry-grid');
  grid.setAttribute('role', 'group');
  grid.setAttribute('aria-label', 'Keyboard');
  const keys = options.cells.map((cell, index) => {
    const key = element('button', 'ogm-text-entry-key');
    key.type = 'button';
    key.tabIndex = -1;
    key.style.gridRow = String(cell.row + 1);
    key.style.gridColumn = `${cell.column + 1} / span ${cell.width}`;
    if (cell.action === 'type') {
      if (cell.character === ' ') {
        key.innerHTML = SPACE_ICON;
        key.setAttribute('aria-label', 'Space');
      } else {
        key.textContent = cell.character;
      }
    } else if (cell.action === 'shift') {
      key.innerHTML = SHIFT_ICON;
      key.setAttribute('aria-label', 'Shift');
      key.setAttribute('aria-pressed', 'false');
    } else if (cell.action === 'delete') {
      key.innerHTML = DELETE_ICON;
      key.setAttribute('aria-label', 'Backspace');
    } else {
      key.innerHTML = DONE_ICON;
      key.classList.add('ogm-text-entry-done');
      key.setAttribute('aria-label', 'Done');
    }
    key.addEventListener('click', () => options.onSelect(index));
    return key;
  });
  grid.append(...keys);
  content.append(slots, status, grid);
  body.append(content);

  const footer = element('div', 'ogm-text-entry-footer');
  const back = options.confirm === 'east' ? 'south' : 'east';
  for (const [icon, label] of [
    [faceIcon(options.confirm), 'Type'],
    [faceIcon(back), 'Delete'],
    [START_ICON, 'Done'],
  ]) {
    const hint = element('span', 'ogm-text-entry-hint');
    hint.innerHTML = icon!;
    hint.append(document.createTextNode(label!));
    footer.append(hint);
  }

  root.append(glows, title, body, footer);

  let selected: HTMLButtonElement | undefined;
  let lowercase = false;
  return {
    root,
    showCase(nextLowercase: boolean) {
      if (lowercase === nextLowercase) return;
      lowercase = nextLowercase;
      options.cells.forEach((cell, index) => {
        const key = keys[index]!;
        if (cell.action === 'shift') key.setAttribute('aria-pressed', String(lowercase));
        if (cell.action === 'type' && cell.character !== ' ') {
          key.textContent = lowercase ? cell.character.toLowerCase() : cell.character;
        }
      });
    },
    focus(index: number) {
      const key = keys[index]!;
      if (key !== selected) {
        selected?.removeAttribute('data-gm-text-entry-active');
        if (selected) selected.tabIndex = -1;
        selected = key;
        key.setAttribute('data-gm-text-entry-active', '');
        key.tabIndex = 0;
      }
      key.focus({ preventScroll: true });
      key.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
    },
    showValue(value: string, full: boolean) {
      const characters = [...value];
      slotViews.forEach((slot, index) => {
        slot.textContent = characters[index] ?? '';
        slot.toggleAttribute('data-caret', !full && index === characters.length);
      });
      // The start of a name stays in view while the name fits; a longer one shows where the next letter goes.
      const next = slotViews[Math.min(characters.length, slotViews.length - 1)]!;
      const end = next.offsetLeft - slotViews[0]!.offsetLeft + next.offsetWidth;
      slots.scrollLeft = Math.max(0, end - slots.clientWidth);
      status.textContent = value ? `Entered text: ${value}` : 'No characters entered';
    },
  };
}
