import { destroy, init } from '@noriginmedia/norigin-spatial-navigation';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import { rawControls } from '../game-menu/raw-controls.testing';
import { DeckExportSheet } from './DeckExportSheet';
import { downloadDeckInstaller } from './downloadDeckInstaller';

vi.mock('./downloadDeckInstaller', () => ({
  DECK_INSTALLER_NAME: 'ogm-deck-install.desktop',
  downloadDeckInstaller: vi.fn(),
}));

afterEach(cleanup);

function renderSheet() {
  const onBack = vi.fn();
  const onClose = vi.fn();
  const { unmount } = render(<DeckExportSheet onBack={onBack} onClose={onClose} />);
  const sheet = screen.getByRole('dialog', { name: 'Play on a handheld' });
  return { onBack, onClose, sheet, unmount, deck: within(sheet).getByRole('button', { name: 'Steam Deck' }) };
}

it('downloads the Steam Deck installer and shows the guide', async () => {
  vi.mocked(downloadDeckInstaller).mockResolvedValueOnce(6144);
  const { sheet, deck, onClose } = renderSheet();
  expect(deck).toHaveFocus();
  fireEvent.click(deck);
  expect(downloadDeckInstaller).toHaveBeenCalledOnce();
  expect(await within(sheet).findByText('ogm-deck-install.desktop')).toBeVisible();
  expect(within(sheet).getByText('6 KB')).toBeVisible();
  expect(within(sheet).getAllByRole('listitem')).toHaveLength(3);
  await waitFor(() => expect(within(sheet).getByRole('button', { name: 'Done' })).toHaveFocus());
  expect(rawControls(sheet)).toEqual([]);
  fireEvent.click(within(sheet).getByRole('button', { name: 'Done' }));
  expect(onClose).toHaveBeenCalledOnce();
});

it('moves focus with the arrows, past the devices that come later', () => {
  const { sheet, deck } = renderSheet();
  const unavailable = within(sheet).getByRole('button', { name: /Android handheld/ });
  expect(unavailable).toBeDisabled();
  unavailable.focus();
  expect(deck).toHaveFocus();
  fireEvent.keyDown(deck, { key: 'ArrowLeft' });
  expect(within(sheet).getByRole('button', { name: 'Close' })).toHaveFocus();
});

it('preserves browser keys and button activation with spatial navigation enabled', async () => {
  init({ shouldFocusDOMNode: true });
  try {
    vi.mocked(downloadDeckInstaller).mockResolvedValueOnce(768);
    const { sheet, deck } = renderSheet();
    expect(fireEvent.keyDown(deck, { key: 'Enter' })).toBe(true);
    fireEvent.click(deck);
    const guide = await within(sheet).findByRole('region', { name: 'Installation instructions' });
    guide.focus();
    expect(fireEvent.keyDown(guide, { key: 'ArrowDown' })).toBe(true);
    const done = within(sheet).getByRole('button', { name: 'Done' });
    done.focus();
    expect(fireEvent.keyDown(done, { key: 'Enter' })).toBe(true);
    /* The keyboard stays in the sheet. */
    const back = within(sheet).getByRole('button', { name: 'Back' });
    back.focus();
    expect(fireEvent.keyDown(back, { key: 'Tab', shiftKey: true })).toBe(false);
    expect(back).not.toHaveFocus();
    expect(sheet).toContainElement(document.activeElement as HTMLElement);
  } finally {
    destroy();
  }
});

it('keeps download failures retryable and backs out one step at a time', async () => {
  vi.mocked(downloadDeckInstaller).mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(768);
  const { sheet, deck, onBack } = renderSheet();
  fireEvent.click(deck);
  expect(await within(sheet).findByRole('alert')).toHaveTextContent('Couldn’t download the installer.');
  fireEvent.click(within(sheet).getByRole('button', { name: 'Steam Deck' }));
  expect(await within(sheet).findByText('768 B')).toBeVisible();
  fireEvent.keyDown(sheet, { key: 'Escape' });
  expect(within(sheet).getByRole('button', { name: 'Steam Deck' })).toHaveFocus();
  expect(onBack).not.toHaveBeenCalled();
  fireEvent.click(within(sheet).getByRole('button', { name: 'Back' }));
  expect(onBack).toHaveBeenCalledOnce();
});

it('cancels a pending installer when it closes', () => {
  vi.mocked(downloadDeckInstaller).mockImplementationOnce(() => new Promise(() => undefined));
  const { sheet, deck, onBack, unmount } = renderSheet();
  fireEvent.click(deck);
  const back = within(sheet).getByRole('button', { name: 'Back' });
  expect(back).toHaveFocus();
  expect(deck).toBeDisabled();
  fireEvent.click(deck);
  const [signal] = vi.mocked(downloadDeckInstaller).mock.lastCall!;
  expect(signal?.aborted).toBe(false);
  fireEvent.keyDown(back, { key: 'Escape' });
  expect(onBack).toHaveBeenCalledOnce();
  unmount();
  expect(signal?.aborted).toBe(true);
});
