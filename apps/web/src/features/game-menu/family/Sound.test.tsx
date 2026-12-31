import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { SoundBlock } from './Sound';

function renderSound() {
  render(
    <SoundBlock
      open
      sliders={[{ label: 'Music', icon: 'volume', value: 0.5, onChange: vi.fn() }]}
      muted={false}
      onMute={vi.fn()}
      haptics
      onHaptics={vi.fn()}
    />,
  );
}

afterEach(() => {
  cleanup();
  delete (navigator as { vibrate?: unknown }).vibrate;
});

describe('SoundBlock haptics', () => {
  it('shows Haptics only where navigator.vibrate exists and keeps the rest of the block', () => {
    expect(typeof navigator.vibrate).not.toBe('function');
    renderSound();
    expect(screen.queryByRole('button', { name: 'Haptics' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Mute' })).toBeInTheDocument();
    expect(screen.getByRole('slider', { name: 'Music' })).toBeInTheDocument();
    cleanup();

    Object.defineProperty(navigator, 'vibrate', { configurable: true, value: vi.fn() });
    renderSound();
    expect(screen.getByRole('button', { name: 'Haptics' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: 'Mute' })).toBeInTheDocument();
    expect(screen.getByRole('slider', { name: 'Music' })).toBeInTheDocument();
  });
});
