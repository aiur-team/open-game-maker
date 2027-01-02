import { fireEvent, render, screen } from '@testing-library/react';
import { useRef } from 'react';
import { afterEach, expect, it, vi } from 'vitest';

import { installControllerFocus } from './controller-focus';
import { useControllerBack } from './controller-navigation';

let dispose: (() => void) | undefined;
afterEach(() => dispose?.());

function Page({ onInput, onBack }: { onInput(value: string): void; onBack(): void }) {
  const page = useRef<HTMLDivElement>(null);
  useControllerBack(page, true, onBack);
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
it('moves a slider once for a press sideways, leaves it up and down, and only goes back on Escape', () => {
  const onInput = vi.fn();
  const onBack = vi.fn();
  render(<Page onInput={onInput} onBack={onBack} />);
  const slider = screen.getByRole('slider', { name: 'Text size' });
  const next = screen.getByRole('button', { name: 'Next' });
  for (const [element, top] of [[slider, 0] as const, [next, 100] as const]) {
    element.getBoundingClientRect = () => new DOMRect(0, top, 80, 40);
    element.getClientRects = () => [element.getBoundingClientRect()] as unknown as DOMRectList;
  }
  dispose = installControllerFocus();
  slider.focus();
  fireEvent.keyDown(slider, { key: 'ArrowRight' });
  fireEvent.keyDown(slider, { key: 'ArrowLeft' });
  expect(onInput.mock.calls).toEqual([['3'], ['2']]);
  expect(slider).toHaveFocus();
  fireEvent.keyDown(slider, { key: 'ArrowDown' });
  expect(next).toHaveFocus();
  /* Nothing lies to the left, though the slider comes before it in the page. */
  fireEvent.keyDown(next, { key: 'ArrowLeft' });
  expect(next).toHaveFocus();
  expect(onBack).not.toHaveBeenCalled();
  fireEvent.keyDown(next, { key: 'Escape' });
  expect(onBack).toHaveBeenCalledOnce();
});
