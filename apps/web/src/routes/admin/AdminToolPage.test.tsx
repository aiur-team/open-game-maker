import { fireEvent, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { MemoryRouter, Route, Routes } from 'react-router';
import { afterEach, expect, it, vi } from 'vitest';

import { GlassButton, GlassSelect } from '../../components/glass';
import { installControllerFocus } from '../../lib/input/controller-focus';
import { AdminToolPage } from './AdminToolPage';

let dispose: (() => void) | undefined;
afterEach(() => dispose?.());

/** Puts a control on screen, where jsdom has no layout. */
function place(element: HTMLElement, left: number, top: number, width: number, height = 40) {
  const box = new DOMRect(left, top, width, height);
  element.getBoundingClientRect = () => box;
  element.getClientRects = () => [box] as unknown as DOMRectList;
  return element;
}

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

it('moves the controller by where the controls lie, never in page order, and changes the selected owner', () => {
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
      <button aria-controls="studio-menu-panel" aria-expanded={false}>
        Menu
      </button>
    </MemoryRouter>,
  );
  const back = place(screen.getByRole('button', { name: 'Back' }), 14, 22, 40);
  const menu = place(screen.getByRole('button', { name: 'Menu' }), 332, 20, 44, 44);
  const owner = place(screen.getByRole('combobox', { name: 'Owner' }), 14, 98, 362);
  place(screen.getByRole('button', { name: 'Unavailable' }), 14, 150, 362);
  const last = place(screen.getByRole('button', { name: 'Import' }), 14, 200, 362);
  dispose = installControllerFocus();
  const press = (key: string) => fireEvent.keyDown(document.activeElement!, { key });

  press('ArrowDown');
  expect(back).toHaveFocus();
  press('ArrowRight');
  expect(menu).toHaveFocus();
  press('ArrowRight');
  expect(menu).toHaveFocus();

  press('ArrowDown');
  expect(owner).toHaveFocus();
  press('ArrowRight');
  expect(owner).toHaveValue('maker');
  expect(selectOwner).toHaveBeenCalledWith('maker');
  expect(owner).toHaveFocus();

  press('ArrowDown');
  expect(last).toHaveFocus();
  press('ArrowDown');
  expect(last).toHaveFocus();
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
