import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import { Rail } from '../../features/editor/Rail';
import { FocusZone, initFocus } from './focus';
import { startGamepadPoller, ZONE_EVENT } from './gamepad';

afterEach(() => vi.restoreAllMocks());

it('enters a zone of library controls and moves past hidden or disabled actions', () => {
  initFocus();
  render(
    <>
      <FocusZone id="editor-bar-test" domNavigation="horizontal">
        <button>Back to games</button>
        <button disabled>Play</button>
        <button hidden>Edit</button>
        <button>Menu</button>
      </FocusZone>
      <FocusZone id="editor-tools-test" domNavigation="vertical">
        <button disabled>Place</button>
        <button>Scenes</button>
      </FocusZone>
    </>,
  );
  const back = screen.getByRole('button', { name: 'Back to games' });
  const menu = screen.getByRole('button', { name: 'Menu' });
  const scenes = screen.getByRole('button', { name: 'Scenes' });
  // JSDOM has no layout. Only the visible, enabled controls get a rectangle.
  for (const control of [back, menu, scenes]) {
    vi.spyOn(control, 'getClientRects').mockReturnValue([new DOMRect(0, 0, 40, 40)] as unknown as DOMRectList);
  }

  fireEvent.pointerDown(document.body);
  expect(document.documentElement).toHaveAttribute('data-focus-input', 'pointer');
  window.dispatchEvent(new CustomEvent(ZONE_EVENT, { detail: 'prev' }));
  expect(scenes).toHaveFocus();
  scenes.blur();
  window.dispatchEvent(new CustomEvent(ZONE_EVENT, { detail: 'next' }));
  expect(document.documentElement).toHaveAttribute('data-focus-input', 'keyboard');
  expect(back).toHaveFocus();
  fireEvent.keyDown(back, { key: 'ArrowRight' });
  expect(menu).toHaveFocus();
  window.dispatchEvent(new CustomEvent(ZONE_EVENT, { detail: 'next' }));
  expect(scenes).toHaveFocus();
});

it('keeps shoulder button navigation inside the open modal', () => {
  initFocus();
  render(
    <>
      <FocusZone id="editor-bar-modal-test" domNavigation="horizontal">
        <button>Back to games</button>
      </FocusZone>
      <div role="dialog" aria-modal="true" aria-label="Menu">
        <button>Close menu</button>
      </div>
    </>,
  );
  const back = screen.getByRole('button', { name: 'Back to games' });
  vi.spyOn(back, 'getClientRects').mockReturnValue([new DOMRect(0, 0, 40, 40)] as unknown as DOMRectList);
  const close = screen.getByRole('button', { name: 'Close menu' });
  close.focus();

  window.dispatchEvent(new CustomEvent(ZONE_EVENT, { detail: 'next' }));

  expect(close).toHaveFocus();
});

it('cycles through regular editor controls and skips an empty canvas zone', () => {
  initFocus();
  render(
    <>
      <FocusZone id="editor-tools-traversal" domNavigation="vertical">
        <button>Place</button>
      </FocusZone>
      <Rail categories={[{ id: 'props', label: 'Props', kind: 'items' }]} onChange={vi.fn()} />
      <div data-testid="hidden-strip" data-focus-zone="editor-hidden-strip" />
      <FocusZone id="editor-canvas-traversal" domNavigation="horizontal">
        <div aria-label="Editor canvas" />
      </FocusZone>
      <FocusZone id="editor-bar-traversal" domNavigation="horizontal">
        <button>Back to games</button>
      </FocusZone>
    </>,
  );
  const place = screen.getByRole('button', { name: 'Place' });
  const props = screen.getByRole('button', { name: 'Props' });
  Object.defineProperty(screen.getByTestId('hidden-strip'), 'checkVisibility', { value: () => false });
  const back = screen.getByRole('button', { name: 'Back to games' });
  for (const control of [place, props, back]) {
    vi.spyOn(control, 'getClientRects').mockReturnValue([new DOMRect(0, 0, 40, 40)] as unknown as DOMRectList);
  }
  place.focus();

  window.dispatchEvent(new CustomEvent(ZONE_EVENT, { detail: 'next' }));
  expect(props).toHaveFocus();
  window.dispatchEvent(new CustomEvent(ZONE_EVENT, { detail: 'next' }));
  expect(back).toHaveFocus();
  window.dispatchEvent(new CustomEvent(ZONE_EVENT, { detail: 'prev' }));
  expect(props).toHaveFocus();
});

it('activates the focused editor control with gamepad A while spatial focus is initialized', () => {
  initFocus();
  const onPlay = vi.fn();
  render(
    <FocusZone id="editor-bar-activation" domNavigation="horizontal">
      <button onClick={onPlay}>Play</button>
    </FocusZone>,
  );
  screen.getByRole('button', { name: 'Play' }).focus();

  let tick: FrameRequestCallback | undefined;
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
    tick = callback;
    return 1;
  });
  vi.stubGlobal('cancelAnimationFrame', vi.fn());
  vi.stubGlobal('navigator', {
    getGamepads: () => [{ index: 0, axes: [], buttons: [{ pressed: true, value: 1 }] }],
  });
  const stop = startGamepadPoller();
  try {
    tick?.(16);
    expect(onPlay).toHaveBeenCalledOnce();
  } finally {
    stop();
    vi.unstubAllGlobals();
  }
});
