import { init, setFocus } from '@noriginmedia/norigin-spatial-navigation';
import { render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { initFocus } from './focus';
import { ZONE_EVENT } from './gamepad';

vi.mock('@noriginmedia/norigin-spatial-navigation', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@noriginmedia/norigin-spatial-navigation')>()),
  init: vi.fn(),
  setFocus: vi.fn(),
}));

it('keeps gamepad zone navigation inside the focused modal', () => {
  initFocus();
  expect(init).toHaveBeenCalledOnce();
  render(
    <>
      <div data-focus-zone="editor">
        <button>Play</button>
      </div>
      <div role="dialog" aria-modal="true" aria-label="Live voice">
        <button>Mute</button>
      </div>
    </>,
  );

  const cycle = () => window.dispatchEvent(new CustomEvent(ZONE_EVENT, { detail: 'next' }));
  screen.getByRole('button', { name: 'Mute' }).focus();
  cycle();
  expect(setFocus).not.toHaveBeenCalled();

  screen.getByRole('button', { name: 'Play' }).focus();
  cycle();
  expect(setFocus).toHaveBeenCalledWith('editor');
});

it('marks gamepad navigation so focused controls show a visible focus ring', () => {
  initFocus();
  window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown' }));
  expect(document.documentElement.dataset.focusInput).toBe('gamepad');
});
