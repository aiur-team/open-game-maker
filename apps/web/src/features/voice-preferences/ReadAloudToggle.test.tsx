import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import { ReadAloudToggle } from './ReadAloudToggle';
import { loadVoicePreferences } from './settings';

afterEach(() => {
  cleanup();
  localStorage.clear();
});

// This toggle replaced the Settings switch, so it must save the choice the reply reader loads.
it('turns reading replies aloud on and off', () => {
  render(<ReadAloudToggle />);
  const toggle = screen.getByRole('button', { name: 'Read replies aloud' });
  fireEvent.click(toggle);
  expect(loadVoicePreferences().readReplies).toBe(true);
  expect(toggle).toHaveAttribute('aria-pressed', 'true');
  fireEvent.click(toggle);
  expect(loadVoicePreferences().readReplies).toBe(false);
});
