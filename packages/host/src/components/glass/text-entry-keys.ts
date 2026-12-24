import { TEXT_ENTRY_COLUMNS, type TextEntryCell } from '../../text-entry.js';

const stroke = (width: number, height: number, weight: number, path: string) =>
  `<svg viewBox="0 0 24 24" width="${width}" height="${height}" fill="none" stroke="currentColor" stroke-width="${weight}" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${path}</svg>`;

/** The boards' own drawings (Player.dc.html). */
const KEYS = {
  delete: {
    label: 'Backspace',
    icon: stroke(24, 24, 2.2, '<path d="M9 5h11v14H9l-6-7z"/><path d="M12 9.5l5 5M17 9.5l-5 5"/>'),
  },
  done: { label: 'Done', icon: stroke(26, 26, 3, '<path d="M5 12.5l4.5 4.5L19 7.5"/>') },
  shift: { label: 'Shift', icon: stroke(24, 24, 2.2, '<path d="M12 4l8 8.5h-4.5V20h-7v-7.5H4z"/>') },
  space: { label: 'Space', icon: stroke(30, 24, 2.2, '<path d="M3 10v5h18v-5"/>') },
};

/** The letter keys for a controller. Done stays beside the field when the letters are away. */
export function createTextEntryKeys(
  document: Document,
  cells: readonly TextEntryCell[],
  onSelect: (index: number) => void,
) {
  const grid = document.createElement('div');
  grid.className = 'ogm-text-entry-grid';
  grid.setAttribute('role', 'group');
  grid.setAttribute('aria-label', 'Keyboard');
  grid.style.setProperty('--te-columns', String(TEXT_ENTRY_COLUMNS));
  const keys = cells.map((cell, index) => {
    const key = document.createElement('button');
    key.className = 'ogm-text-entry-key';
    key.type = 'button';
    key.tabIndex = -1;
    key.style.gridRow = String(cell.row + 1);
    key.style.gridColumn = `${cell.column + 1} / span ${cell.width}`;
    key.hidden = cell.page === 'symbols';
    const action = cell.action === 'type' && cell.character === ' ' ? 'space' : cell.action;
    const drawn = action === 'type' || action === 'symbols' ? undefined : KEYS[action];
    if (action === 'symbols') {
      key.textContent = '#+=';
      key.setAttribute('aria-label', 'Symbols');
    } else if (drawn) {
      key.innerHTML = drawn.icon;
      key.setAttribute('aria-label', drawn.label);
    } else if (cell.action === 'type') {
      key.textContent = cell.character;
    }
    if (cell.action === 'shift') key.setAttribute('aria-pressed', 'false');
    if (cell.action === 'done') {
      key.classList.add('ogm-text-entry-done');
      /* The app's forms name their button. The keys keep the board's tick. */
      const word = document.createElement('span');
      word.className = 'ogm-text-entry-word';
      word.textContent = KEYS.done.label;
      key.append(word);
      key.tabIndex = 0;
    }
    key.addEventListener('click', () => onSelect(index));
    return key;
  });
  grid.append(...keys);

  let selected: HTMLButtonElement | undefined;
  let lowercase = false;
  let shown: 'letters' | 'symbols' = 'letters';
  return {
    grid,
    /** Symbols stand in the place of the letters, and the key that brought them brings the letters back. */
    showPage(page: 'letters' | 'symbols') {
      if (shown === page) return;
      shown = page;
      cells.forEach((cell, index) => {
        const key = keys[index]!;
        key.hidden = cell.page !== undefined && cell.page !== page;
        if (cell.action !== 'symbols') return;
        key.textContent = page === 'symbols' ? 'ABC' : '#+=';
        key.setAttribute('aria-label', page === 'symbols' ? 'Letters' : 'Symbols');
      });
    },
    showCase(nextLowercase: boolean) {
      if (lowercase === nextLowercase) return;
      lowercase = nextLowercase;
      cells.forEach((cell, index) => {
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
        selected = key;
        key.setAttribute('data-gm-text-entry-active', '');
      }
      key.focus({ preventScroll: true });
      key.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
    },
  };
}
