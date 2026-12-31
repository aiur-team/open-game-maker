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

it('steps on from a zone inside another one', () => {
  initFocus();
  render(
    <>
      <div data-focus-zone="tools">
        <button>Select</button>
      </div>
      <div data-focus-zone="panel">
        <button>Cards</button>
        <div data-focus-zone="properties">
          <button>Speed</button>
        </div>
      </div>
      <div data-focus-zone="canvas">
        <button>Goblin</button>
      </div>
    </>,
  );
  const step = (from: string, detail: 'prev' | 'next') => {
    screen.getByRole('button', { name: from }).focus();
    window.dispatchEvent(new CustomEvent(ZONE_EVENT, { detail }));
    return vi.mocked(setFocus).mock.lastCall?.[0];
  };
  expect(step('Cards', 'next')).toBe('properties');
  expect(step('Speed', 'next')).toBe('canvas');
  expect(step('Speed', 'prev')).toBe('tools');
});

it('passes over a zone a stylesheet took off the screen', () => {
  initFocus();
  const { container } = render(
    ['tools', 'change', 'canvas'].map((zone) => (
      <div key={zone} data-focus-zone={zone}>
        <button>{zone}</button>
      </div>
    )),
  );
  const change = container.querySelectorAll('[data-focus-zone="change"], [data-focus-zone="change"] *');
  change.forEach((element) => Object.assign(element, { checkVisibility: () => false }));
  screen.getByRole('button', { name: 'tools' }).focus();
  window.dispatchEvent(new CustomEvent(ZONE_EVENT, { detail: 'next' }));
  expect(setFocus).toHaveBeenLastCalledWith('canvas');
});

it('marks gamepad navigation so focused controls show a visible focus ring', () => {
  initFocus();
  window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown' }));
  expect(document.documentElement.dataset.focusInput).toBe('gamepad');
});
