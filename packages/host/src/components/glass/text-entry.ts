import type { ControlInputModality } from '../../overlay-modality.js';
import type { TextEntryCell } from '../../text-entry.js';
import { createTextEntryField, type TextEntryFieldOptions } from './text-entry-field.js';
import { createTextEntryKeys } from './text-entry-keys.js';
import { TEXT_ENTRY_CSS } from './text-entry-style.js';

type ConfirmPosition = 'east' | 'south';

const FACE_POINTS = [
  [12, 4.6],
  [19.4, 12],
  [12, 19.4],
  [4.6, 12],
];
const START_ICON =
  '<svg viewBox="0 0 30 24" width="32" height="26" aria-hidden="true"><rect x="2" y="7" width="26" height="10" rx="5" fill="currentColor"/><path class="ogm-text-entry-start-line" d="M11 12h8" stroke-width="2" stroke-linecap="round"/></svg>';
const CANCEL_ICON =
  '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>';

function faceIcon(position: ConfirmPosition): string {
  const lit = position === 'east' ? 1 : 2;
  const circles = FACE_POINTS.map(
    ([x, y], index) =>
      `<circle cx="${x}" cy="${y}" r="3.4" fill="${index === lit ? 'var(--te-ink)' : 'none'}" stroke="currentColor" stroke-width="1.6"/>`,
  );
  return `<svg viewBox="0 0 24 24" width="26" height="26" aria-hidden="true">${circles.join('')}</svg>`;
}

function part<K extends keyof HTMLElementTagNameMap>(document: Document, tag: K, name: string) {
  const item = document.createElement(tag);
  item.className = `ogm-text-entry-${name}`;
  return item;
}

/** What the controller's buttons do. */
function createHints(document: Document, confirm: ConfirmPosition): HTMLElement {
  const footer = part(document, 'div', 'footer');
  for (const [icon, label] of [
    [faceIcon(confirm), 'Type'],
    [faceIcon(confirm === 'east' ? 'south' : 'east'), 'Delete'],
    [START_ICON, 'Done'],
  ]) {
    const hint = part(document, 'span', 'hint');
    hint.innerHTML = icon!;
    hint.append(document.createTextNode(label!));
    footer.append(hint);
  }
  return footer;
}

function addStyle(document: Document): void {
  const id = 'ogm-handheld-text-entry-style';
  if (document.getElementById(id)) return;
  const style = document.createElement('style');
  style.id = id;
  style.textContent = TEXT_ENTRY_CSS;
  document.head.append(style);
}

export interface GlassTextEntryOptions extends Omit<TextEntryFieldOptions, 'label'> {
  title: string;
  cells: readonly TextEntryCell[];
  maxLength: number;
  confirm: ConfirmPosition;
  onSelect(index: number): void;
  onCancel(): void;
}

export function createGlassTextEntry(document: Document, options: GlassTextEntryOptions) {
  addStyle(document);
  const root = document.createElement('dialog');
  root.className = 'ogm-handheld-text-entry';
  root.setAttribute('data-gm-text-entry', '');
  root.setAttribute('aria-label', options.title);
  root.setAttribute('aria-modal', 'true');
  root.style.setProperty('--te-slots', String(options.maxLength));
  root.style.setProperty('--te-rows', String(Math.max(...options.cells.map((cell) => cell.row)) + 1));

  const glows = part(document, 'div', 'glows');
  glows.setAttribute('aria-hidden', 'true');
  for (let index = 0; index < 4; index += 1) glows.append(document.createElement('i'));

  const title = part(document, 'h2', 'title');
  const words = document.createElement('span');
  words.textContent = options.title;
  title.append(words);

  /* A controller cancels with its own button. Fingers and a mouse need one to press. */
  const cancel = part(document, 'button', 'cancel');
  cancel.type = 'button';
  cancel.innerHTML = CANCEL_ICON;
  cancel.setAttribute('aria-label', 'Cancel');
  cancel.addEventListener('click', options.onCancel);

  const status = part(document, 'div', 'status');
  status.setAttribute('role', 'status');
  status.setAttribute('aria-atomic', 'true');

  const field = createTextEntryField(document, { ...options, label: options.title });
  const keys = createTextEntryKeys(document, options.cells, options.onSelect);
  const body = part(document, 'div', 'body');
  const content = part(document, 'div', 'content');
  content.append(field.field, status, keys.grid);
  body.append(content);
  const card = part(document, 'div', 'card');
  card.append(title, body, cancel);
  root.append(glows, card, createHints(document, options.confirm));

  return {
    root,
    field,
    showCase: keys.showCase,
    showPage: keys.showPage,
    focusKey: keys.focus,
    /** The letters for a controller. Fingers and keys get the field alone. */
    showInput(input: ControlInputModality) {
      const letters = input === 'gamepad';
      root.dataset.input = input;
      root.classList.toggle('ogm-text-entry-letters', letters);
      root.classList.toggle('ogm-text-entry-typing', !letters);
      field.field.toggleAttribute('inert', letters);
      field.wait(false);
    },
    showValue(value: string, full: boolean, caret?: number) {
      field.show(value, full, caret);
      /* The field says by itself what is typed into it. */
      if (root.dataset.input !== 'gamepad') status.textContent = '';
      else status.textContent = value ? `Entered text: ${value}` : 'No characters entered';
    },
  };
}
