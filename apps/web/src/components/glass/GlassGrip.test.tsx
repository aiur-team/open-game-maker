import { fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { expect, it, vi } from 'vitest';
import { GlassGrip } from './GlassGrip';

const SIZE = 100;
/** Rows in so many columns, each 100 by 100. */
function List({ columns }: { columns: number }) {
  const [rows, setRows] = useState(['a', 'b', 'c', 'd', 'e', 'f']);
  return (
    <div>
      {rows.map((row, index) => (
        <div
          key={row}
          data-grip-row
          ref={(element) => {
            const left = (index % columns) * SIZE;
            const top = Math.floor(index / columns) * SIZE;
            if (element) element.getBoundingClientRect = () => new DOMRect(left, top, SIZE, SIZE);
          }}
        >
          <GlassGrip
            label={`Move ${row}`}
            index={index}
            count={rows.length}
            onMove={(to) => setRows((now) => now.filter((each) => each !== row).toSpliced(to, 0, row))}
          />
        </div>
      ))}
    </div>
  );
}
const order = () =>
  screen
    .getAllByRole('button')
    .map((each) => each.getAttribute('aria-label')!.at(-1))
    .join('');
vi.stubGlobal(
  'DOMRect',
  class {
    constructor(
      public left: number,
      public top: number,
      private width: number,
      private height: number,
    ) {}
    get right() {
      return this.left + this.width;
    }
    get bottom() {
      return this.top + this.height;
    }
  },
);
const drag = (name: string, clientX: number, clientY: number) => {
  fireEvent.pointerDown(screen.getByRole('button', { name }));
  window.dispatchEvent(new MouseEvent('pointermove', { clientX, clientY }));
  fireEvent.pointerUp(window);
};
const press = (name: string, ...keys: string[]) => {
  fireEvent.click(screen.getByRole('button', { name }));
  for (const key of keys) fireEvent.keyDown(screen.getByRole('button', { name }), { key });
};

it('moves a row to the place under the pointer and with the arrows when the rows stand in columns', async () => {
  render(<List columns={3} />);
  drag('Move a', 250, 50);
  await vi.waitFor(() => expect(order()).toBe('bcadef'));
  press('Move a', 'ArrowDown');
  expect(order()).toBe('bcdefa');
  press('Move b', 'ArrowRight');
  expect(order()).toBe('cbdefa');
});

it('follows the height alone beside a single column, and leaves left and right to the page', async () => {
  render(<List columns={1} />);
  drag('Move a', 400, 250);
  await vi.waitFor(() => expect(order()).toBe('bcadef'));
  press('Move a', 'ArrowRight');
  expect(order()).toBe('bcadef');
});
