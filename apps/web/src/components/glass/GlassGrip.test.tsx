import { act, fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { expect, it, vi } from 'vitest';
import { GlassGrip } from './GlassGrip';

const SIZE = 100;
/** Rows in so many columns, each 100 by 100. */
function List({ columns, names = 'abcdef', tall }: { columns: number; names?: string; tall?: string }) {
  const [rows, setRows] = useState([...names]);
  return (
    <div>
      {rows.map((row, index) => (
        <div
          key={row}
          data-grip-row
          ref={(element) => {
            const left = (index % columns) * SIZE;
            const above = columns === 1 && tall && rows.indexOf(tall) < index ? SIZE : 0;
            const top = Math.floor(index / columns) * SIZE + above;
            if (element)
              element.getBoundingClientRect = () => new DOMRect(left, top, SIZE, row === tall ? 2 * SIZE : SIZE);
          }}
        >
          <GlassGrip
            label={`Move ${row}`}
            index={index}
            count={rows.length}
            onMove={(to) =>
              setRows((now) => {
                const rest = now.filter((each) => each !== row);
                return [...rest.slice(0, to), row, ...rest.slice(to)];
              })
            }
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
      public width: number,
      public height: number,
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

it('goes down to the end of a short last line', () => {
  render(<List columns={3} names="abcde" />);
  press('Move c', 'ArrowDown');
  expect(order()).toBe('abdec');
});

it('passes a taller row once, not back and forth', async () => {
  render(<List columns={1} names="abc" tall="b" />);
  fireEvent.pointerDown(screen.getByRole('button', { name: 'Move a' }));
  const move = (clientY: number) => act(() => void window.dispatchEvent(new MouseEvent('pointermove', { clientY })));
  move(110);
  expect(order()).toBe('abc');
  for (const y of [210, 211, 212]) {
    move(y);
    expect(order()).toBe('bac');
  }
  fireEvent.pointerUp(window);
});

it('follows the height alone beside a single column, and leaves left and right to the page', async () => {
  render(<List columns={1} />);
  drag('Move a', 400, 250);
  await vi.waitFor(() => expect(order()).toBe('bcadef'));
  press('Move a', 'ArrowRight');
  expect(order()).toBe('bcadef');
});
