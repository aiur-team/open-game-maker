import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';

import { Conversation } from './Conversation';

function scrollable(log: HTMLElement, scrollTop: number) {
  Object.defineProperties(log, {
    scrollHeight: { configurable: true, value: 1000 },
    clientHeight: { configurable: true, value: 400 },
    scrollTop: { configurable: true, writable: true, value: scrollTop },
  });
}

/** The reader turns the wheel at the newest message. */
function scrollBack(log: HTMLElement, scrollTop: number) {
  scrollable(log, 600);
  fireEvent.scroll(log);
  fireEvent.wheel(log);
  log.scrollTop = scrollTop;
  fireEvent.scroll(log);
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

  scrollBack(log, 100);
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
    // The animation's layout scroll can arrive before the resize observer.
    fireEvent.scroll(log);
    resize();
    expect(log.scrollTop).toBe(1000);
    expect(screen.queryByRole('button', { name: 'Scroll to latest message' })).toBeNull();

    log.scrollTop = 100;
    fireEvent.scroll(log);
    resize();
    expect(log.scrollTop).toBe(100);
    unmount();
    expect(disconnect).toHaveBeenCalledOnce();
  } finally {
    vi.unstubAllGlobals();
  }
});

it('follows asynchronous history rows only while pinned to the latest message', async () => {
  render(
    <Conversation>
      <div data-testid="history">Messages</div>
    </Conversation>,
  );
  const log = screen.getByRole('log');
  const history = screen.getByTestId('history');
  scrollable(log, 600);
  fireEvent.scroll(log);

  await act(async () => {
    Object.defineProperty(log, 'scrollHeight', { configurable: true, value: 1300 });
    history.append(document.createElement('p'));
  });
  expect(log.scrollTop).toBe(1300);
  expect(screen.queryByRole('button', { name: 'Scroll to latest message' })).toBeNull();

  scrollBack(log, 100);
  await act(async () => {
    Object.defineProperty(log, 'scrollHeight', { configurable: true, value: 1400 });
    history.append(document.createElement('p'));
  });
  expect(log.scrollTop).toBe(100);
  expect(screen.getByRole('button', { name: 'Scroll to latest message' })).toBeVisible();
});

it('returns to the bottom after a successful message send from scrollback', async () => {
  const { rerender } = render(<Conversation latestRequest={0}>Earlier message</Conversation>);
  const log = screen.getByRole('log');
  scrollBack(log, 100);
  expect(screen.getByRole('button', { name: 'Scroll to latest message' })).toBeVisible();
  rerender(<Conversation latestRequest={0}>Earlier message, new response</Conversation>);
  expect(log.scrollTop).toBe(100);

  rerender(<Conversation latestRequest={1}>Reply sent</Conversation>);
  expect(log.scrollTop).toBe(1000);
  expect(screen.queryByRole('button', { name: 'Scroll to latest message' })).toBeNull();
  await act(async () => {
    Object.defineProperty(log, 'scrollHeight', { configurable: true, value: 1300 });
    log.append(document.createElement('p'));
  });
  expect(log.scrollTop).toBe(1300);
});

it('releases the latest pin before a requested history jump starts scrolling', async () => {
  const onJumpResolved = vi.fn();
  const { rerender } = render(
    <Conversation jumpTarget="old-review" onJumpResolved={onJumpResolved}>
      Loading history
    </Conversation>,
  );
  const log = screen.getByRole('log');
  scrollable(log, 600);
  fireEvent.scroll(log);
  const source = document.createElement('div');
  source.id = 'old-review';
  source.scrollIntoView = vi.fn();
  await act(async () => {
    log.append(source);
  });
  await waitFor(() => expect(source.scrollIntoView).toHaveBeenCalledOnce());
  expect(onJumpResolved).toHaveBeenCalledOnce();

  // Smooth scrolling has started but the first scroll event is still queued.
  log.scrollTop = 200;
  // Clearing the request causes a parent commit before the event can mark the reader as away.
  rerender(<Conversation>History loaded</Conversation>);
  expect(log.scrollTop).toBe(200);
});

it('cancels a source jump when the creator returns to the latest message first', async () => {
  const onJumpResolved = vi.fn();
  const { rerender } = render(
    <Conversation jumpTarget="old-review" onJumpResolved={onJumpResolved}>
      Loading history
    </Conversation>,
  );
  const log = screen.getByRole('log');
  scrollable(log, 100);
  fireEvent.scroll(log);
  rerender(<Conversation latestRequest={1}>Reply sent</Conversation>);
  const source = document.createElement('div');
  source.id = 'old-review';
  source.scrollIntoView = vi.fn();
  await act(async () => {
    log.append(source);
  });
  expect(source.scrollIntoView).not.toHaveBeenCalled();
  expect(onJumpResolved).not.toHaveBeenCalled();
  expect(log.scrollTop).toBe(1000);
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

// #3719: the list redraws after the reader scrolls and before the browser reports that scroll.
it.each(['a redraw', 'a new line'])(
  'leaves the reader in place when %s lands before the scroll event',
  async (what) => {
    const { rerender } = render(<Conversation>Message</Conversation>);
    const log = screen.getByRole('log');
    scrollable(log, 600);
    fireEvent.scroll(log);

    fireEvent.wheel(log);
    log.scrollTop = 200;
    if (what === 'a redraw') rerender(<Conversation>Message, redrawn</Conversation>);
    else
      await act(async () => {
        Object.defineProperty(log, 'scrollHeight', { configurable: true, value: 1300 });
        log.append(document.createElement('p'));
      });
    fireEvent.scroll(log);
    expect(log.scrollTop).toBe(200);
    expect(screen.getByRole('button', { name: 'Scroll to latest message' })).toBeVisible();
  },
);

// A late font shortens a line, so the browser moves the list up, and the next page lands before anything reports it.
it.each([
  ['nobody touched the list', undefined],
  ['the reader last touched it two seconds ago', 2000],
])('follows when the list moved up as its content changed and %s', async (_, ago) => {
  const now = vi.spyOn(performance, 'now').mockReturnValue(10_000);
  try {
    render(<Conversation>Message</Conversation>);
    const log = screen.getByRole('log');
    scrollable(log, 600);
    fireEvent.scroll(log);
    if (ago) {
      fireEvent.wheel(log);
      now.mockReturnValue(10_000 + ago);
    }
    log.scrollTop = 500;
    await act(async () => {
      Object.defineProperty(log, 'scrollHeight', { configurable: true, value: 1300 });
      log.append(document.createElement('p'));
    });
    expect(log.scrollTop).toBe(1300);
    expect(screen.queryByRole('button', { name: 'Scroll to latest message' })).toBeNull();
  } finally {
    now.mockRestore();
  }
});
