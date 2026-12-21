import type { GameManifest } from '@ogm/contracts/browser';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import { ControllerDesigner } from './ControllerDesigner';
import { addPreset, editControl, EMPTY_DESIGN, type Design } from './design-model';

afterEach(cleanup);

const inputs: GameManifest['inputs'] = { actions: { move: 'stick', aim: 'stick', block: 'button', jump: 'button' } };
const frame = { width: 390, height: 844 };
const Designer = ({
  seed = EMPTY_DESIGN,
  onSave = vi.fn(),
  hidden,
}: {
  seed?: Design;
  onSave?: (design: Design) => void;
  hidden?: boolean;
}) => <ControllerDesigner inputs={inputs} seed={seed} frame={frame} onSave={onSave} hidden={hidden} />;

it('adds a set from the + as icons, lists each member, and opens a member from the list', () => {
  render(<Designer />);
  expect(screen.queryByRole('group', { name: 'Placed controls' })).toBeNull();
  const plus = screen.getByRole('button', { name: 'Add a control' });
  fireEvent.click(plus);
  expect(plus.getAttribute('aria-expanded')).toBe('true');
  const sets = screen.getByRole('group', { name: 'Add a control' });
  /* Tab goes from the + into its sets: they follow it in the document even though they draw above it. */
  expect(
    plus.compareDocumentPosition(within(sets).getAllByRole('button')[0]!) & Node.DOCUMENT_POSITION_FOLLOWING,
  ).toBeTruthy();
  expect(
    within(sets)
      .getAllByRole('button')
      .map((orb) => orb.textContent),
  ).toEqual(['', '', '']);
  fireEvent.click(within(sets).getByRole('button', { name: /^Diamond/ }));
  expect(screen.queryByRole('group', { name: 'Add a control' })).toBeNull();
  expect(document.activeElement).toBe(plus);
  const list = screen.getByRole('group', { name: 'Placed controls' });
  expect(
    within(list)
      .getAllByRole('button')
      .map((row) => row.textContent),
  ).toEqual(['Button 1', 'Button 2', 'Button 3', 'Button 4']);
  /* The new set's first member is selected, ready to set up. */
  expect(within(list).getByRole('button', { name: 'Button 1' }).getAttribute('aria-pressed')).toBe('true');
  fireEvent.click(within(list).getByRole('button', { name: 'Button 3' }));
  expect(within(list).getByRole('button', { name: 'Button 3' }).getAttribute('aria-pressed')).toBe('true');
  expect(screen.getByRole('group', { name: 'Control settings' })).toBeTruthy();
});

it('closes the sets on Escape and hands focus back to the +', () => {
  render(<Designer />);
  const plus = screen.getByRole('button', { name: 'Add a control' });
  fireEvent.click(plus);
  fireEvent.keyDown(within(screen.getByRole('group', { name: 'Add a control' })).getAllByRole('button')[0]!, {
    key: 'Escape',
  });
  expect(screen.queryByRole('group', { name: 'Add a control' })).toBeNull();
  expect(document.activeElement).toBe(plus);
});

it('starts from its seed and lists it', () => {
  let seed = addPreset(EMPTY_DESIGN, 'single', 0.2, 0.8, frame);
  seed = editControl(seed, seed.controls[0]!.id, { type: 'stick', action: 'move' });
  seed = addPreset(seed, 'single', 0.8, 0.8, frame);
  render(<Designer seed={seed} />);
  const rows = within(screen.getByRole('group', { name: 'Placed controls' })).getAllByRole('button');
  expect(rows.map((row) => row.textContent)).toEqual(['Joystick 1Move', 'Button 1']);
});

it('saves each change, not the seed it opened with', () => {
  const onSave = vi.fn();
  render(<Designer onSave={onSave} />);
  expect(onSave).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Add a control' }));
  fireEvent.click(screen.getByRole('button', { name: /^Single/ }));
  expect(onSave).toHaveBeenLastCalledWith(
    expect.objectContaining({ controls: [expect.objectContaining({ type: 'button' })] }),
  );
  fireEvent.change(screen.getByLabelText('Does'), { target: { value: 'jump' } });
  expect(onSave).toHaveBeenLastCalledWith(
    expect.objectContaining({ controls: [expect.objectContaining({ action: 'jump' })] }),
  );
});

it('offers only what the host draws: no second set of four, and each action once', () => {
  render(<Designer />);
  const plus = screen.getByRole('button', { name: 'Add a control' });
  fireEvent.click(plus);
  fireEvent.click(screen.getByRole('button', { name: /^Diamond/ }));
  fireEvent.click(plus);
  expect((screen.getByRole('button', { name: /^GameCube/ }) as HTMLButtonElement).disabled).toBe(true);
  expect((screen.getByRole('button', { name: /^Single/ }) as HTMLButtonElement).disabled).toBe(false);
  fireEvent.keyDown(screen.getByRole('button', { name: /^Single/ }), { key: 'Escape' });
  fireEvent.change(screen.getByLabelText('Does'), { target: { value: 'jump' } });
  fireEvent.click(screen.getByRole('button', { name: 'Button 2' }));
  const jump = within(screen.getByLabelText('Does')).getByRole('option', { name: 'Jump' }) as HTMLOptionElement;
  expect(jump.disabled).toBe(true);
});

it('keeps its work while hidden', () => {
  const { rerender } = render(<Designer />);
  fireEvent.click(screen.getByRole('button', { name: 'Add a control' }));
  fireEvent.click(screen.getByRole('button', { name: /^Single/ }));
  rerender(<Designer hidden />);
  rerender(<Designer />);
  expect(within(screen.getByRole('group', { name: 'Placed controls' })).getAllByRole('button')).toHaveLength(1);
});
