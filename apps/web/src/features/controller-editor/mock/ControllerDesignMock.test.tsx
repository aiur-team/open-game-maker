import type { GameManifest } from '@ogm/contracts/browser';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';

import { cloneItemsFor } from './clones';
import { ControllerDesignMock } from './ControllerDesignMock';

afterEach(cleanup);

const inputs: GameManifest['inputs'] = { actions: { move: 'stick', block: 'button' } };

it('adds a set from the + as icons, lists each member, and opens a member from the list', () => {
  render(<ControllerDesignMock inputs={inputs} seed={[]} />);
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
  render(<ControllerDesignMock inputs={inputs} seed={[]} />);
  const plus = screen.getByRole('button', { name: 'Add a control' });
  fireEvent.click(plus);
  fireEvent.keyDown(within(screen.getByRole('group', { name: 'Add a control' })).getAllByRole('button')[0]!, {
    key: 'Escape',
  });
  expect(screen.queryByRole('group', { name: 'Add a control' })).toBeNull();
  expect(document.activeElement).toBe(plus);
});

it('starts from a copied game with its controls listed and no actions', () => {
  render(<ControllerDesignMock inputs={inputs} seed={cloneItemsFor('Goblin Cellar')} />);
  const rows = within(screen.getByRole('group', { name: 'Placed controls' })).getAllByRole('button');
  expect(rows.map((row) => row.textContent)).toEqual(['Joystick 1', 'Joystick 2', 'Button 1', 'Button 2', 'Button 3']);
});

it('keeps its work while hidden', () => {
  const { rerender } = render(<ControllerDesignMock inputs={inputs} seed={cloneItemsFor('Restorebound')} />);
  fireEvent.click(screen.getByRole('button', { name: 'Add a control' }));
  fireEvent.click(screen.getByRole('button', { name: /^Single/ }));
  rerender(<ControllerDesignMock inputs={inputs} seed={cloneItemsFor('Restorebound')} hidden />);
  rerender(<ControllerDesignMock inputs={inputs} seed={cloneItemsFor('Restorebound')} />);
  expect(within(screen.getByRole('group', { name: 'Placed controls' })).getAllByRole('button')).toHaveLength(4);
});
