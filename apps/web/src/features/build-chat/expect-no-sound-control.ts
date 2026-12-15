import { screen } from '@testing-library/react';
import { expect } from 'vitest';

/** "A mute button that isn't in the design" (#2964, #2284): outside a live call no chat offers a sound switch. */
export function expectNoStandingSoundControl() {
  expect(screen.queryByRole('button', { name: /aloud|mute|speaker|sound|volume/i })).toBeNull();
}
