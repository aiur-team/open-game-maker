import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import { GlassDevSwatches, GlassSegmented, GlassSlider } from '.';

afterEach(cleanup);

// #4461: what the chat suggests is seen on the setting itself, and heard.
it('marks the suggested value on a slider, a choice and a colour', () => {
  const levels = ['Easy', 'Normal'].map((label) => ({ value: label, label, suggested: label === 'Easy' }));
  const colours = ['#d03030', '#2f6bff'].map((color) => ({
    ...{ value: color, label: color, color },
    suggested: color === '#2f6bff',
  }));
  render(
    <>
      <GlassSlider
        aria-label="Speed"
        value={3}
        max={10}
        displayValue="3"
        suggested={{ value: 5, label: '5' }}
        readOnly
      />
      <GlassSegmented label="Difficulty" value="Normal" options={levels} onValueChange={vi.fn()} />
      <GlassDevSwatches label="Cape" value="#d03030" options={colours} onValueChange={vi.fn()} />
    </>,
  );
  expect(screen.getByRole('img', { name: 'Suggested: 5' })).toBeVisible();
  const suggested = screen.getAllByRole('button').filter((each) => each.getAttribute('aria-description'));
  expect(suggested).toEqual([
    screen.getByRole('button', { name: 'Easy' }),
    screen.getByRole('button', { name: '#2f6bff' }),
  ]);
});
