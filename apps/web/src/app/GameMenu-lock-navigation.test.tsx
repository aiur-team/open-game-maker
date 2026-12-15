import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it } from 'vitest';
import { GameMenuProvider, useGameMenu } from './GameMenu';

it('closes and cannot reopen the global menu while a save operation is locked', () => {
  function Controls() {
    const menu = useGameMenu();
    return (
      <>
        <output>{menu.globalOpen ? 'open' : 'closed'}</output>
        <button onClick={() => menu.setGlobalOpen(true)}>Open global</button>
        <button onClick={() => menu.setCloseLocked(true)}>Lock</button>
        <button onClick={() => menu.setCloseLocked(false)}>Unlock</button>
      </>
    );
  }
  render(
    <GameMenuProvider>
      <Controls />
    </GameMenuProvider>,
  );
  fireEvent.click(screen.getByText('Open global'));
  expect(screen.getByText('open')).toBeTruthy();
  fireEvent.click(screen.getByText('Lock'));
  fireEvent.click(screen.getByText('Open global'));
  expect(screen.getByText('closed')).toBeTruthy();
  fireEvent.click(screen.getByText('Unlock'));
  fireEvent.click(screen.getByText('Open global'));
  expect(screen.getByText('open')).toBeTruthy();
});
