import { fireEvent, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { MemoryRouter, Route, Routes } from 'react-router';
import { expect, it, vi } from 'vitest';

import { GlassButton, GlassSelect } from '../../components/glass';
import { AdminToolPage } from './AdminToolPage';

function mailPage(overlay?: ReactNode) {
  return (
    <MemoryRouter initialEntries={['/settings/tools/mail/m_1']}>
      {overlay}
      <Routes>
        <Route
          path="/settings/tools/mail/:messageId"
          element={
            <AdminToolPage title="Message" back="/settings/tools/mail">
              <h2 tabIndex={-1}>Invitation</h2>
            </AdminToolPage>
          }
        />
        <Route path="/settings/tools/mail" element={<h1>Outbox</h1>} />
      </Routes>
    </MemoryRouter>
  );
}

it('uses the page Back action for the Escape key sent by the controller', () => {
  render(mailPage());
  const message = screen.getByRole('heading', { name: 'Invitation' });
  message.focus();
  fireEvent.keyDown(message, { key: 'Escape' });
  expect(screen.getByRole('heading', { name: 'Outbox' })).toBeVisible();
});

it('goes back when the closed Studio Menu button holds focus', () => {
  render(
    mailPage(
      <button aria-controls="studio-menu-panel" aria-expanded={false}>
        Menu
      </button>,
    ),
  );
  const menu = screen.getByRole('button', { name: 'Menu' });
  menu.focus();
  fireEvent.keyDown(menu, { key: 'Escape' });
  expect(screen.getByRole('heading', { name: 'Outbox' })).toBeVisible();
});

it('moves the controller through enabled form controls and changes the selected owner', () => {
  const selectOwner = vi.fn();
  render(
    <MemoryRouter>
      <AdminToolPage title="Import a game" back="/settings/tools">
        <GlassSelect aria-label="Owner" defaultValue="you" onChange={(event) => selectOwner(event.currentTarget.value)}>
          <option value="you">You</option>
          <option value="maker">Maker</option>
        </GlassSelect>
        <GlassButton disabled>Unavailable</GlassButton>
        <GlassButton>Import</GlassButton>
      </AdminToolPage>
    </MemoryRouter>,
  );

  fireEvent.keyDown(document.body, { key: 'ArrowDown' });
  const back = screen.getByRole('button', { name: 'Back' });
  expect(back).toHaveFocus();

  fireEvent.keyDown(back, { key: 'ArrowDown' });
  const owner = screen.getByRole('combobox', { name: 'Owner' });
  expect(owner).toHaveFocus();
  fireEvent.keyDown(owner, { key: 'ArrowRight' });
  expect(owner).toHaveValue('maker');
  expect(selectOwner).toHaveBeenCalledWith('maker');
  expect(owner).toHaveFocus();

  fireEvent.keyDown(owner, { key: 'ArrowDown' });
  expect(screen.getByRole('button', { name: 'Import' })).toHaveFocus();
});

it.each([
  ['the studio menu', <span aria-controls="studio-menu-panel" aria-expanded="true" />],
  ['a dialog', <div role="dialog" aria-modal="true" />],
])('leaves Escape to %s while it is open', (_name, overlay) => {
  const { rerender } = render(mailPage(overlay));
  fireEvent.keyDown(document.body, { key: 'Escape' });
  expect(screen.getByRole('heading', { name: 'Invitation' })).toBeVisible();

  rerender(mailPage());
  fireEvent.keyDown(document.body, { key: 'Escape' });
  expect(screen.getByRole('heading', { name: 'Outbox' })).toBeVisible();
});
