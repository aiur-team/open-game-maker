import type { MiniCanvas } from '../mini/index.js';
import type { MenuItem } from './index.js';
import type { MenuRenderer } from './renderer.js';

const MIN_ROW_HEIGHT = 24;
const ROW_GAP = 4;
const MARGIN = 8;

export function createCanvasRenderer(
  root: MiniCanvas,
  items: readonly MenuItem[],
  title?: string,
): MenuRenderer<MenuItem> {
  const context = root.getContext('2d');
  if (!context) throw new TypeError('createMenu requires a 2D canvas');
  const { width, height } = root;
  const font = context.font;
  const rowHeight = Math.max(MIN_ROW_HEIGHT, Number.parseInt(font, 10) || 0);
  const rowStep = rowHeight + ROW_GAP;
  const rows = items.map((item) => ({ item, label: item.label, disabled: item.disabled }));
  const positions = new Map(items.map((item, index) => [item, index]));
  const selectable = rows.filter((row) => !row.disabled).map(({ item }) => item);
  const x = Math.floor(width / 2);
  const left = Math.floor(width / 8);
  const titleHeight = title ? rowStep : 0;
  const visibleRows = Math.max(1, Math.floor((height - 2 * MARGIN - titleHeight + ROW_GAP) / rowStep));
  const contentHeight = titleHeight + Math.max(0, Math.min(items.length, visibleRows) * rowStep - ROW_GAP);
  const top = Math.max(0, Math.floor((height - contentHeight) / 2));
  let first = 0;

  function show(focused: MenuItem | undefined): void {
    const index = focused ? positions.get(focused)! : 0;
    first = Math.max(index - visibleRows + 1, Math.min(first, index));
    const visible = rows.slice(first, first + visibleRows);
    context.save();
    try {
      context.globalAlpha = 1;
      context.fillStyle = '#0b1324';
      context.fillRect(0, 0, width, height);
      for (const [row, { item }] of visible.entries()) {
        context.fillStyle = item === focused ? '#29599a' : '#1a2b46';
        context.fillRect(left, top + titleHeight + row * rowStep, width - 2 * left, rowHeight);
      }
      context.fillStyle = '#ffffff';
      if (font) context.font = font;
      context.textAlign = 'center';
      context.textBaseline = 'middle';
      if (title) context.fillText(title, x, top + Math.floor(titleHeight / 2));
      for (const [row, { label, disabled }] of visible.entries()) {
        context.globalAlpha = disabled ? 0.55 : 1;
        context.fillText(label, x, top + titleHeight + row * rowStep + Math.floor(rowHeight / 2));
      }
    } finally {
      context.restore();
    }
  }

  return {
    dom: false,
    items: () => selectable,
    primary: (available) => available.find((item) => item.primary),
    canFocus: (item) => selectable.includes(item),
    center: (item) => ({ x, y: positions.get(item)! * rowStep }),
    activate: (item) => item.onSelect(),
    show,
    setVisible(visible) {
      if (!visible) context.clearRect(0, 0, width, height);
    },
  };
}
