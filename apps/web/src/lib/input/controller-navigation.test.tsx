import { fireEvent, render, screen } from '@testing-library/react';
import { useRef } from 'react';
import { expect, it, vi } from 'vitest';

import { useControllerNavigation } from './controller-navigation';

function Page({ onInput }: { onInput(value: string): void }) {
  const page = useRef<HTMLDivElement>(null);
  useControllerNavigation(page, true);
  return (
    <div ref={page}>
      <input
        type="range"
        aria-label="Text size"
        min={1}
        max={3}
        defaultValue={2}
        onInput={(event) => onInput(event.currentTarget.value)}
      />
      <button type="button">Next</button>
    </div>
  );
}

// A controller's stick arrives as keys the browser did not send itself, so a slider would not move on its own.
it('moves a slider sideways and leaves it up and down', () => {
  const onInput = vi.fn();
  render(<Page onInput={onInput} />);
  const slider = screen.getByRole('slider', { name: 'Text size' });
  slider.focus();
  fireEvent.keyDown(slider, { key: 'ArrowRight' });
  fireEvent.keyDown(slider, { key: 'ArrowLeft' });
  expect(onInput.mock.calls).toEqual([['3'], ['2']]);
  expect(slider).toHaveFocus();
  fireEvent.keyDown(slider, { key: 'ArrowDown' });
  expect(screen.getByRole('button', { name: 'Next' })).toHaveFocus();
});
