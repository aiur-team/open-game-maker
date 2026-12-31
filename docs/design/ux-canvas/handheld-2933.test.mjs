// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';

import { preview } from './test-preview.mjs';

const states = [
  'sign-in',
  'sign-in-google',
  'email-keyboard',
  'email-uppercase',
  'email-symbols',
  'check-email',
  'check-email-invalid',
  'check-email-expired',
  'code-keyboard',
  'passkey-offer',
  'library',
  'library-menu',
  'game-open',
  'game-open-player',
  'game-settings',
  'access',
  'device-picker',
  'device-loading',
  'device-error',
  'deck-guide',
  'gameplay',
  'pause-menu',
  'pause-menu-player',
  'more-menu',
  'game-controls',
  'game-controls-show',
  'game-controls-hide',
  'settings-controls',
  'settings-controls-show',
  'settings-controls-hide',
];

function frame(root, state, width) {
  return root.querySelector(`[data-state="${state}"][data-width="${width}"]`);
}

describe('handheld design board', () => {
  it('shows every state at both handheld resolutions with one controller focus', () => {
    const root = preview('Handheld2933.dc.html');
    expect(root.querySelectorAll('[data-state][data-width]')).toHaveLength(states.length * 2);
    for (const state of states) {
      for (const width of [640, 752]) {
        const screen = frame(root, state, width);
        expect(screen, `${state} at ${width}`).not.toBeNull();
        expect(screen.style.width).toBe(`${width}px`);
        expect(screen.style.height).toBe(`${width === 640 ? 480 : 560}px`);
        expect(screen.querySelectorAll('[data-controller-focus]')).toHaveLength(state === 'gameplay' ? 0 : 1);
      }
    }
  });

  it('keeps the library-to-play and settings paths visible without replacing the game screen', () => {
    const root = preview('Handheld2933.dc.html');
    expect(frame(root, 'sign-in', 640).querySelector('[aria-label="Email"]')).not.toBeNull();
    expect(frame(root, 'email-keyboard', 640).querySelector('[aria-label="Keyboard"]')).not.toBeNull();
    for (const state of ['email-keyboard', 'email-symbols']) {
      const keyboard = frame(root, state, 640).querySelector('[aria-label="Keyboard"]');
      expect(keyboard.textContent).toContain('Shift');
      expect(keyboard.textContent).toContain('Symbols');
    }
    for (const digit of '0123456789') {
      expect(frame(root, 'email-keyboard', 640).textContent).toContain(digit);
    }
    for (const [state, label] of [
      ['email-uppercase', 'Shift'],
      ['email-symbols', 'Symbols'],
    ]) {
      const button = [...frame(root, state, 640).querySelectorAll('button')].find((item) => item.textContent === label);
      expect(button.getAttribute('aria-pressed')).toBe('true');
    }
    expect(frame(root, 'check-email', 640).querySelector('[aria-label="Enter code"]')).not.toBeNull();
    expect(frame(root, 'code-keyboard', 640).querySelector('[aria-label="Numeric keyboard"]')).not.toBeNull();
    expect(frame(root, 'sign-in-google', 640).textContent).toContain('Continue with Google');
    expect(frame(root, 'check-email-invalid', 640).querySelector('[role="alert"]').textContent).toContain('not right');
    const expired = frame(root, 'check-email-expired', 640);
    expect(expired.querySelector('[role="alert"]').textContent).toContain('expired');
    expect(expired.querySelector('[data-controller-focus]').textContent).toBe('Send a new link');
    expect(frame(root, 'passkey-offer', 640).textContent).toContain('Add a passkey');
    expect(frame(root, 'library', 640).querySelector('[aria-label="Blobs VS Blocks"]')).not.toBeNull();
    expect(frame(root, 'library', 640).querySelector('[aria-label="New game"]')).not.toBeNull();
    expect(frame(root, 'library-menu', 640).textContent).toContain('Settings');
    expect(frame(root, 'game-open', 640).querySelector('[aria-label="Play Blobs VS Blocks"]')).not.toBeNull();
    expect(frame(root, 'game-open', 640).querySelector('[aria-label="Edit Blobs VS Blocks"]')).not.toBeNull();
    expect(frame(root, 'game-open', 640).querySelector('[aria-label="Game settings"]')).not.toBeNull();
    expect(frame(root, 'game-open-player', 640).querySelector('[aria-label="Edit Blobs VS Blocks"]')).toBeNull();
    expect(frame(root, 'access', 640).textContent).toContain('Download');
    expect(frame(root, 'gameplay', 640).querySelector('[aria-label="Open game menu"]')).not.toBeNull();
    expect(frame(root, 'gameplay', 640).querySelector('[role="dialog"]')).toBeNull();
    expect(frame(root, 'gameplay', 640).querySelector('[aria-label="Schematic game view"]')).not.toBeNull();
    for (const state of ['access', 'device-picker', 'device-loading', 'device-error', 'deck-guide']) {
      expect(frame(root, state, 640).querySelector('[data-underlay="game-settings"]')).not.toBeNull();
    }
    expect(frame(root, 'pause-menu', 640).textContent).toContain('Restart');
    expect(frame(root, 'pause-menu-player', 640).querySelector('[aria-label="Edit"]')).toBeNull();
    expect(frame(root, 'more-menu', 640).textContent).toContain('Controls');
  });

  it('shows the existing device availability and both control settings', () => {
    const root = preview('Handheld2933.dc.html');
    const devices = frame(root, 'device-picker', 640);
    expect(devices.querySelector('[aria-label="Miyoo Mini Flip"]').getAttribute('aria-disabled')).toBe('true');
    expect(devices.querySelector('[aria-label="Miyoo Mini Flip"]').textContent).not.toContain('Soon');
    expect(devices.querySelector('[aria-label="Steam Deck"]').getAttribute('aria-disabled')).not.toBe('true');
    expect(devices.querySelector('[aria-label="Steam Deck"]').textContent).not.toContain('Soon');
    expect(frame(root, 'device-loading', 640).querySelector('[role="status"]').textContent).toContain('Downloading');
    expect(frame(root, 'device-error', 640).querySelector('[role="alert"]').textContent).toContain('try again');
    for (const state of ['game-controls', 'settings-controls']) {
      for (const mode of ['auto', 'show', 'hide']) {
        for (const width of [640, 752]) {
          const screen = frame(root, state + (mode === 'auto' ? '' : `-${mode}`), width);
          const options = [...screen.querySelector('[aria-label="On-screen controls"]').querySelectorAll('button')];
          expect(
            options.find((button) => button.textContent.trim().toLowerCase() === mode).getAttribute('aria-pressed'),
          ).toBe('true');
          expect(screen.querySelector('[aria-label="Touch button side"]').getAttribute('aria-disabled')).toBe(
            String(mode === 'hide'),
          );
        }
      }
    }
  });
});
