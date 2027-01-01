import { fireEvent, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import type { PanelChange } from '../panel-changes';
import { declare, move, open, slider } from './settings.testing';

const weight = { kind: 'slider', min: 0, max: 10, step: 1 };
/** What a chest may hold: one column, of chances. */
const chest = [
  declare(
    'loot.chest',
    'Chests',
    { kind: 'table', rowLabel: 'label', columns: [{ key: 'weight', label: 'Weight', widget: weight, share: true }] },
    [
      { id: 'potion', label: 'Potion', weight: 2 },
      { id: 'fire', label: 'Fire potion', weight: 4 },
      { id: 'food', label: 'Food', weight: 4 },
      { id: 'coins', label: 'Coins', weight: 0 },
    ],
  ),
];
/** Computer rivals of a puzzle game, each with a list tuned by hand that no column shows. */
const rows = [
  { name: 'Kit', pace: 4, style: 'calm', bold: false, moves: [3, 1, 2] },
  { name: 'Ari', pace: 7, style: 'wild', bold: true, moves: [1, 1] },
];
const styles = { kind: 'choice', options: ['calm', 'wild'].map((value) => ({ value, label: value })) };
const rivals = [
  declare(
    'match.rivals',
    'Rivals',
    {
      kind: 'table',
      rowLabel: 'name',
      columns: [
        { key: 'pace', label: 'Pace', widget: { kind: 'slider', min: 1, max: 9 } },
        { key: 'style', label: 'Style', widget: styles },
        { key: 'bold', label: 'Bold', widget: { kind: 'toggle' } },
      ],
    },
    rows,
  ),
];
const last = ({ onCommands }: ReturnType<typeof open>) => (onCommands.mock.lastCall![0][0] as { value: unknown }).value;

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

/* A weight alone says nothing: 2 may be half of all or next to nothing. */
it('shows chances as parts of the whole, and no choice of the one column', () => {
  const { container } = open(chest);
  expect([...container.querySelectorAll('.ogm-table-row output')].map((part) => part.textContent)).toEqual([
    '20%',
    '40%',
    '40%',
    '0%',
  ]);
  expect(screen.queryByRole('group', { name: 'Chests' })).toBeNull();
});

/* A chest with nothing in it looks like a fault. */
it('stops the last chance at one step', () => {
  const editor = open(chest, {
    'loot.chest': (chest[0]!.default as object[]).map((row, at) => ({ ...row, weight: at ? 0 : 2 })),
  });
  move('Potion', 0);
  fireEvent.blur(slider('Potion'));
  expect(last(editor)).toMatchObject([{ weight: 1 }, { weight: 0 }, { weight: 0 }, { weight: 0 }]);
});

it('saves one drag as one step, with all that no column shows', () => {
  const editor = open(rivals);
  fireEvent.pointerDown(slider('Ari, Pace'), { pointerId: 1 });
  [6, 5, 3].forEach((pace) => move('Ari, Pace', pace));
  expect(editor.onCommands).not.toHaveBeenCalled();
  fireEvent.pointerUp(slider('Ari, Pace'), { pointerId: 1 });
  expect(editor.onCommands).toHaveBeenCalledOnce();
  expect(last(editor)).toEqual([rows[0], { ...rows[1], pace: 3 }]);
});

it('shows one column at a time, and keeps it after a change and a reset of the whole list', () => {
  const onPanelRevert = vi.fn();
  const editor = open(rivals, {}, { onPanelRevert });
  fireEvent.click(screen.getByRole('button', { name: 'Style' }));
  expect(screen.queryByRole('slider')).toBeNull();
  fireEvent.change(screen.getByRole('combobox', { name: 'Kit, Style' }), { target: { value: 'wild' } });
  expect(last(editor)).toEqual([{ ...rows[0], style: 'wild' }, rows[1]]);
  expect(screen.getByRole<HTMLSelectElement>('combobox', { name: 'Kit, Style' }).value).toBe('wild');
  fireEvent.click(screen.getByRole('button', { name: 'Reset Rivals' }));
  const [changes] = onPanelRevert.mock.lastCall as [PanelChange[]];
  expect(changes.flatMap(({ resets }) => resets)).toEqual([
    { op: 'reset', control: 'match.rivals', targets: 'global' },
  ]);
  fireEvent.click(screen.getByRole('button', { name: 'Bold' }));
  fireEvent.click(screen.getByRole('switch', { name: 'Kit, Bold' }));
  expect((last(editor) as typeof rows)[0]!.bold).toBe(true);
});
