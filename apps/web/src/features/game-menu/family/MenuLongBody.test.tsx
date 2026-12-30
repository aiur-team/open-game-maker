import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { MenuPanel } from './MenuPanel';

/* jsdom lays nothing out, so each test says how long the list is, how much of it shows and where the panel starts. */
let list: { long: number; shown: number; at: number };
let panelTop: number;
const scrollBy = vi.fn();

beforeEach(() => {
  list = { long: 1200, shown: 500, at: 0 };
  panelTop = 280;
  scrollBy.mockReset();
  const size = (name: 'scrollHeight' | 'clientHeight' | 'scrollTop', value: () => number) =>
    vi.spyOn(HTMLElement.prototype, name, 'get').mockImplementation(value);
  size('scrollHeight', () => list.long);
  size('clientHeight', () => list.shown);
  size('scrollTop', () => list.at);
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(function (this: HTMLElement) {
    return this.classList.contains('mf-foot') ? 100 : 0;
  });
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(
    () => new DOMRect(10, panelTop, 370, 500),
  );
  HTMLElement.prototype.scrollBy = scrollBy;
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  delete (HTMLElement.prototype as Partial<HTMLElement>).scrollBy;
});

const open = (moreLabel?: string) =>
  render(
    <MenuPanel label="Credits" title="Credits" onBack={vi.fn()} moreLabel={moreLabel}>
      <p>Levels by Ada Example</p>
    </MenuPanel>,
  );
const button = () => screen.getByRole('button', { name: 'Show more credits', hidden: true });
const body = () => screen.getByText('Levels by Ada Example').parentElement!;

/* #3833, Kevin on the credits: "more clearly indicated scrolling via blurred gradient transition", "allow to expand". */
it('shows that a list goes on, and opens it before it turns the page', () => {
  open('Show more credits');
  expect(button().closest('[inert]')).toBeNull();
  expect(body()).not.toHaveClass('is-open');

  fireEvent.click(button());
  expect(body()).toHaveClass('is-open');
  expect(scrollBy).not.toHaveBeenCalled();

  fireEvent.click(button());
  expect(scrollBy).toHaveBeenCalledWith({ top: 300, behavior: 'smooth' });
});

it('turns the page at once where the panel has no room to grow, as on a phone held sideways', () => {
  panelTop = 20;
  open('Show more credits');
  fireEvent.click(button());
  expect(scrollBy).toHaveBeenCalledOnce();
});

it('takes the band and its button away at the end, and leaves the focus on Back', () => {
  open('Show more credits');
  button().focus();
  list.at = 700;
  fireEvent.scroll(body());
  expect(button().closest('[inert]')).not.toBeNull();
  expect(screen.getByRole('button', { name: 'Back' })).toHaveFocus();

  list.at = 300;
  fireEvent.scroll(body());
  expect(button().closest('[inert]')).toBeNull();
});

it('looks again when the phone is turned', () => {
  let resized: () => void = () => undefined;
  class Observer {
    constructor(callback: () => void) {
      resized = callback;
    }
    observe() {}
    disconnect() {}
  }
  vi.stubGlobal('ResizeObserver', Observer);
  list.long = 500;
  open('Show more credits');
  expect(button().closest('[inert]')).not.toBeNull();
  list.shown = 200;
  act(() => resized());
  expect(button().closest('[inert]')).toBeNull();
});

it('shows neither on a list that fits, and never on another page', () => {
  list.long = 500;
  const { unmount } = open('Show more credits');
  expect(button().closest('[inert]')).not.toBeNull();
  unmount();
  list.long = 1200;
  open();
  expect(screen.queryByRole('button', { name: 'Show more credits', hidden: true })).toBeNull();
});

it('marks the head once rows pass under it, and forgets that on another kind of page', () => {
  const page = (bare: boolean) => (
    <MenuPanel label="Paused" title="A game" bare={bare}>
      <p>Levels by Ada Example</p>
    </MenuPanel>
  );
  const { rerender } = render(page(false));
  const head = () => screen.getByRole('heading', { name: 'A game', hidden: true }).parentElement!;
  expect(head()).not.toHaveClass('is-scrolled');
  list.at = 12;
  fireEvent.scroll(body());
  expect(head()).toHaveClass('is-scrolled');
  rerender(page(true));
  rerender(page(false));
  expect(head()).not.toHaveClass('is-scrolled');
});
