import { readFileSync } from 'node:fs';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { Tile } from './Tile';

const game = {
  id: 'g',
  ownerId: 'o',
  repo: null,
  title: 'Moss',
  createdAt: '',
  publishedReleaseId: 'r',
};

const read = (name: string) => readFileSync(new URL(name, import.meta.url), 'utf8');

function stubMotion(reduce: boolean) {
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: reduce && query === '(prefers-reduced-motion: reduce)',
    addEventListener() {},
    removeEventListener() {},
  }));
}

function renderTile(selected = false) {
  const onClick = vi.fn();
  render(
    <div role="gridcell" className={selected ? 'is-selected' : undefined}>
      <Tile game={game} selected={false} tabIndex={0} onClick={onClick} onFocus={vi.fn()} />
    </div>,
  );
  const tile = screen.getByRole('button');
  tile.getBoundingClientRect = () => ({ left: 0, top: 0, width: 200, height: 100 }) as DOMRect;
  return { tile, onClick };
}

beforeEach(() => stubMotion(false));
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it('leans the card toward the touch and lets it settle on release', () => {
  const { tile } = renderTile();
  fireEvent.pointerDown(tile, { pointerType: 'touch', clientX: 200, clientY: 0 });
  // Top-right corner: the card turns about both axes, as far as the restrained limit allows.
  expect(tile).toHaveClass('is-tilting');
  expect(tile.style.getPropertyValue('--tilt-x')).toBe('10.00deg');
  expect(tile.style.getPropertyValue('--tilt-y')).toBe('10.00deg');
  fireEvent.pointerUp(tile, { pointerType: 'touch', clientX: 200, clientY: 0 });
  expect(tile).not.toHaveClass('is-tilting');
});

it('stays still when Reduce Motion is on', () => {
  stubMotion(true);
  const { tile } = renderTile();
  fireEvent.pointerDown(tile, { pointerType: 'touch', clientX: 200, clientY: 0 });
  fireEvent.pointerMove(tile, { pointerType: 'mouse', clientX: 10, clientY: 10 });
  expect(tile).not.toHaveClass('is-tilting');
});

it('gives a scroll back to the browser: a cancelled touch settles the card', () => {
  const { tile } = renderTile();
  fireEvent.pointerDown(tile, { pointerType: 'touch', clientX: 100, clientY: 50 });
  fireEvent.pointerCancel(tile, { pointerType: 'touch' });
  expect(tile).not.toHaveClass('is-tilting');
});

it('still selects on a tap but not after a sideways slide', () => {
  const { tile, onClick } = renderTile();
  fireEvent.pointerDown(tile, { pointerType: 'touch', clientX: 100, clientY: 50 });
  fireEvent.pointerUp(tile, { pointerType: 'touch', clientX: 102, clientY: 50 });
  fireEvent.click(tile);
  expect(onClick).toHaveBeenCalledTimes(1);

  fireEvent.pointerDown(tile, { pointerType: 'touch', clientX: 20, clientY: 50 });
  fireEvent.pointerMove(tile, { pointerType: 'touch', clientX: 160, clientY: 50 });
  fireEvent.pointerUp(tile, { pointerType: 'touch', clientX: 160, clientY: 50 });
  fireEvent.click(tile);
  expect(onClick).toHaveBeenCalledTimes(1);
  // Only the slide's own click is swallowed; the keyboard still opens the game.
  fireEvent.click(tile);
  expect(onClick).toHaveBeenCalledTimes(2);
});

it('follows the mouse on hover with a gentler lean and leaves the opened game still', () => {
  const { tile } = renderTile();
  fireEvent.pointerMove(tile, { pointerType: 'mouse', clientX: 0, clientY: 100 });
  // A hovering mouse leans at most 1.5 degrees; a touch keeps the full 10.
  expect(tile.style.getPropertyValue('--tilt-x')).toBe('-1.50deg');
  expect(tile.style.getPropertyValue('--tilt-y')).toBe('-1.50deg');
  fireEvent.pointerLeave(tile, { pointerType: 'mouse' });
  expect(tile).not.toHaveClass('is-tilting');
  cleanup();
  const opened = renderTile(true).tile;
  fireEvent.pointerMove(opened, { pointerType: 'mouse', clientX: 0, clientY: 100 });
  expect(opened).not.toHaveClass('is-tilting');
});

it('opens a tap that follows a slide the browser sent no click for', () => {
  const { tile, onClick } = renderTile();
  fireEvent.pointerDown(tile, { pointerType: 'touch', clientX: 20, clientY: 50 });
  fireEvent.pointerMove(tile, { pointerType: 'touch', clientX: 160, clientY: 50 });
  fireEvent.pointerUp(tile, { pointerType: 'touch', clientX: 160, clientY: 50 });
  fireEvent.pointerDown(tile, { pointerType: 'touch', clientX: 100, clientY: 50 });
  fireEvent.pointerUp(tile, { pointerType: 'touch', clientX: 100, clientY: 50 });
  fireEvent.click(tile);
  expect(onClick).toHaveBeenCalledTimes(1);
});

it('drops the mouse tilt when the card is clicked open', () => {
  const { tile } = renderTile();
  fireEvent.pointerMove(tile, { pointerType: 'mouse', clientX: 150, clientY: 20 });
  expect(tile).toHaveClass('is-tilting');
  fireEvent.click(tile);
  // The opened card stays visible in the desktop rail, so it must not keep the lean it had under the cursor.
  expect(tile).not.toHaveClass('is-tilting');
});

it('floats the logo up to 8px toward the pointer for touch and mouse alike', () => {
  const { tile } = renderTile();
  fireEvent.pointerDown(tile, { pointerType: 'touch', clientX: 200, clientY: 0 });
  expect(tile.style.getPropertyValue('--logo-x')).toBe('8.00px');
  expect(tile.style.getPropertyValue('--logo-y')).toBe('-8.00px');
  fireEvent.pointerUp(tile, { pointerType: 'touch', clientX: 200, clientY: 0 });
  fireEvent.pointerMove(tile, { pointerType: 'mouse', clientX: 50, clientY: 75 });
  expect(tile.style.getPropertyValue('--logo-x')).toBe('-4.00px');
  expect(tile.style.getPropertyValue('--logo-y')).toBe('4.00px');
});

it('lifts the hovered card on its shadow without zooming the card or its cover', () => {
  const hover = read('./games-responsive.css');
  expect(hover).not.toMatch(/scale\(/);
  expect(hover).toMatch(/\.game-tile:hover\s*{[^}]*box-shadow/);
  // The logo floats over the still cover while the card leans.
  expect(read('./games.css')).toMatch(
    /\.game-tile\.is-tilting \.game-logo\s*{[^}]*translate: var\(--logo-x\) var\(--logo-y\)/,
  );
});

it('raises the parallax wrapper above adjacent cards on hover or keyboard focus', () => {
  const sheet = new CSSStyleSheet();
  sheet.replaceSync(read('./games-responsive.css'));
  const finePointer = [...sheet.cssRules].find(
    (rule): rule is CSSMediaRule =>
      rule instanceof CSSMediaRule && rule.conditionText === '(hover: hover) and (pointer: fine)',
  );
  const wrapper = [...finePointer!.cssRules].find(
    (rule): rule is CSSStyleRule =>
      rule instanceof CSSStyleRule &&
      rule.selectorText === '.game-cell-tile[data-scroll-parallax]:has(> .game-tile:is(:hover, :focus-visible))',
  );
  expect(wrapper?.style.getPropertyValue('position')).toBe('relative');
  expect(wrapper?.style.getPropertyValue('z-index')).toBe('5');
});
