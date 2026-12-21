import type { GameManifest } from '@ogm/contracts/browser';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import { ControlInspector } from './ControlInspector';
import { setControls } from './edits';
import { PresetIcon } from './preset-icons';

afterEach(cleanup);

const inputs: GameManifest['inputs'] = {
  actions: { move: 'stick', block: 'button' },
  controls: {
    gameplay: {
      layout: 'stick',
      stick: 'move',
      buttons: [{ action: 'block', icon: 'block', label: 'Block', behavior: 'hold' }],
    },
  },
};
const set = inputs.controls!.gameplay!;

it('picks a button icon from the host artwork, one button per drawing', () => {
  const onSet = vi.fn();
  const entry = setControls(set).find((item) => item.id === 'button:block')!;
  render(<ControlInspector inputs={inputs} set={set} entry={entry} size={100} onSet={onSet} onSize={vi.fn()} />);
  const picker = screen.getByRole('group', { name: 'Icon' });
  const current = within(picker).getByRole('button', { pressed: true });
  expect(current).toHaveAccessibleName('Block');
  expect(current.querySelector('svg')).not.toBeNull();
  /* Down and Hard drop share a drawing, so only the first shows. */
  expect(within(picker).queryByRole('button', { name: 'Hard drop' })).toBeNull();
  fireEvent.click(within(picker).getByRole('button', { name: 'Heart' }));
  expect(onSet.mock.calls[0]![0].buttons[0].icon).toBe('heart');
});

it('keeps the current icon even when another icon has the same drawing', () => {
  const dropSet = { ...set, buttons: [{ ...set.buttons[0]!, icon: 'hard-drop' as const }] };
  const entry = setControls(dropSet).find((item) => item.id === 'button:block')!;
  render(<ControlInspector inputs={inputs} set={dropSet} entry={entry} size={100} onSet={vi.fn()} onSize={vi.fn()} />);
  const picker = screen.getByRole('group', { name: 'Icon' });
  expect(within(picker).getByRole('button', { pressed: true })).toHaveAccessibleName('Hard drop');
  expect(within(picker).getByRole('button', { name: 'Down' })).toBeVisible();
});

it('draws a tap-only game without a stick', () => {
  const { container } = render(
    <PresetIcon preset="game" inputs={{ ...inputs, controls: { gameplay: { ...set, layout: 'tap' } } }} />,
  );
  /* The frame, the star, and dots only: no stick ring with its centre. */
  expect(container.querySelectorAll('g')).toHaveLength(0);
});

it('draws the game layout as its own diagram with a star', () => {
  const { container } = render(
    <>
      <PresetIcon preset="game" inputs={{ ...inputs, controls: { gameplay: { ...set, layout: 'dpad' } } }} />
      <PresetIcon preset="dpad" inputs={inputs} />
    </>,
  );
  const [game, dpad] = container.querySelectorAll('svg');
  expect(game!.querySelectorAll('path')).toHaveLength(2);
  expect(game!.querySelector('path')!.getAttribute('d')).toBe(dpad!.querySelector('path')!.getAttribute('d'));
});
