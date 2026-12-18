import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';

import { MenuAction } from './MenuAction';

// #3406: Edit in the menu row is the shared yellow Edit circle; every other action keeps the glass circle.
it('draws the Edit action as the yellow Edit circle and other actions as glass circles', () => {
  const edit = vi.fn();
  const close = vi.fn();
  render(
    <>
      <MenuAction action={{ id: 'edit', label: 'Edit', icon: 'edit', onSelect: edit }} close={close} ring={<i />} />
      <MenuAction
        action={{ id: 'games', label: 'Games', icon: 'games', onSelect: vi.fn() }}
        close={close}
        ring={<i />}
      />
    </>,
  );
  const button = screen.getByRole('button', { name: 'Edit' });
  expect(button).toHaveClass('menu-circle', 'ogm-tone-create');
  expect(screen.getByRole('button', { name: 'Games' })).toHaveClass('menu-circle', 'ogm-tone-glass');
  fireEvent.click(button);
  expect([close.mock.calls.length, edit.mock.calls.length]).toEqual([1, 1]);
});
