import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';

import { Conversation } from './Conversation';

function scrollable(log: HTMLElement, scrollTop: number) {
  Object.defineProperties(log, {
    scrollHeight: { configurable: true, value: 1000 },
    clientHeight: { configurable: true, value: 400 },
    scrollTop: { configurable: true, writable: true, value: scrollTop },
  });
}

it('reserves manual anchoring for conversations that track the first message', () => {
  const { rerender } = render(<Conversation>Message</Conversation>);
  expect(screen.getByRole('log').classList.contains('conversation-log')).toBe(false);
  rerender(<Conversation firstKey="first">Message</Conversation>);
  expect(screen.getByRole('log').classList.contains('conversation-log')).toBe(true);
});

// Kevin (#2954 r3): scrolled above the latest message, a bottom-centred down arrow scrolls back to it.
it('offers a scroll-to-latest arrow only while the latest message is out of view', () => {
  render(
    <Conversation>
      <p>Message</p>
    </Conversation>,
  );
  const log = screen.getByRole('log');
  expect(screen.queryByRole('button', { name: 'Scroll to latest message' })).toBeNull();

  scrollable(log, 100);
  fireEvent.scroll(log);
  const latest = screen.getByRole('button', { name: 'Scroll to latest message' });
  log.scrollTo = vi.fn();
  fireEvent.click(latest);
  expect(log.scrollTo).toHaveBeenCalledWith({ top: 1000, behavior: 'smooth' });

  scrollable(log, 600);
  fireEvent.scroll(log);
  expect(screen.queryByRole('button', { name: 'Scroll to latest message' })).toBeNull();
});

it('keeps the latest reply visible through a resize unless the reader scrolled away', () => {
  let resize: () => void = () => {};
  const disconnect = vi.fn();
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(callback: () => void) {
        resize = callback;
      }
      observe() {}
      disconnect = disconnect;
    },
  );
  const { unmount } = render(<Conversation>Message</Conversation>);
  try {
    const log = screen.getByRole('log');
    scrollable(log, 600);
    fireEvent.scroll(log);
    Object.defineProperty(log, 'clientHeight', { configurable: true, value: 200 });
    resize();
    expect(log.scrollTop).toBe(1000);

    scrollable(log, 100);
    fireEvent.scroll(log);
    resize();
    expect(log.scrollTop).toBe(100);
    unmount();
    expect(disconnect).toHaveBeenCalledOnce();
  } finally {
    vi.unstubAllGlobals();
  }
});

it('keeps following when a scroll event arrives after the view shrank', () => {
  let resize: () => void = () => {};
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(callback: () => void) {
        resize = callback;
      }
      observe() {}
      disconnect() {}
    },
  );
  try {
    render(<Conversation>Message</Conversation>);
    const log = screen.getByRole('log');
    scrollable(log, 600);
    fireEvent.scroll(log);
    Object.defineProperty(log, 'clientHeight', { configurable: true, value: 200 });
    fireEvent.scroll(log);
    expect(screen.queryByRole('button', { name: 'Scroll to latest message' })).toBeNull();
    resize();
    expect(log.scrollTop).toBe(1000);
  } finally {
    vi.unstubAllGlobals();
  }
});

// #3257: the same for the thread's own scroll to a new reply, which a phone left below the thread: the question had
// wrapped onto more lines, so the composer grew before the browser reported that scroll.
it('stays on the latest message when the composer grows before the last scroll is reported', () => {
  let resize: () => void = () => {};
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(callback: () => void) {
        resize = callback;
      }
      observe() {}
      disconnect() {}
    },
  );
  try {
    const { rerender } = render(<Conversation>Question</Conversation>);
    const log = screen.getByRole('log');
    let view = 472;
    let top = 0;
    Object.defineProperties(log, {
      scrollHeight: { value: 7120 },
      clientHeight: { get: () => view },
      scrollTop: { get: () => top, set: (value: number) => (top = Math.min(value, 7120 - view)) },
    });
    rerender(<Conversation>Reply</Conversation>);
    expect(top).toBe(6648);

    view = 405;
    fireEvent.scroll(log);
    resize();
    expect(top).toBe(6715);
    expect(screen.queryByRole('button', { name: 'Scroll to latest message' })).toBeNull();
  } finally {
    vi.unstubAllGlobals();
  }
});
