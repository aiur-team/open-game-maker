import { readFileSync } from 'node:fs';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { Tile } from './Tile';

const game = {
  id: 'g',
  familyId: 'f',
  ownerId: 'o',
  repo: null,
  title: 'Moss',
  createdAt: '',
  publishedReleaseId: 'r',
};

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
  expect(parseFloat(tile.style.getPropertyValue('--tilt-x'))).toBe(10);
  expect(parseFloat(tile.style.getPropertyValue('--tilt-y'))).toBe(10);
  fireEvent.pointerUp(tile, { pointerType: 'touch', clientX: 200, clientY: 0 });
  expect(tile).not.toHaveClass('is-tilting');
});

it('limits the combined desktop mouse tilt to four degrees at a corner', () => {
  const { tile } = renderTile();
  fireEvent.pointerMove(tile, { pointerType: 'mouse', clientX: 200, clientY: 0 });
  const x = parseFloat(tile.style.getPropertyValue('--tilt-x'));
  const y = parseFloat(tile.style.getPropertyValue('--tilt-y'));
  expect(Math.hypot(x, y)).toBeLessThanOrEqual(4);
  expect(x).toBeCloseTo(4 * Math.SQRT1_2);
  expect(y).toBeCloseTo(4 * Math.SQRT1_2);
});

it.each(['mouse', 'touch'])('caps total logo parallax toward the %s pointer', (pointerType) => {
  const { tile } = renderTile();
  fireEvent.pointerDown(tile, { pointerType, clientX: 100, clientY: 50 });
  fireEvent.pointerMove(tile, { pointerType, clientX: 200, clientY: 0 });

  const x = Number(tile.style.getPropertyValue('--tilt-px'));
  const y = Number(tile.style.getPropertyValue('--tilt-py'));
  expect(Math.hypot(x, y)).toBeCloseTo(1, 10);
  expect(x).toBeCloseTo(Math.SQRT1_2);
  expect(y).toBeCloseTo(-Math.SQRT1_2);

  fireEvent.pointerMove(tile, { pointerType, clientX: 200, clientY: 50 });
  expect(Number(tile.style.getPropertyValue('--tilt-px'))).toBe(1);
  expect(Number(tile.style.getPropertyValue('--tilt-py'))).toBe(0);
  fireEvent.pointerUp(tile, { pointerType, clientX: 200, clientY: 50 });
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

it('follows the mouse on hover and leaves the opened game still', () => {
  const { tile } = renderTile();
  fireEvent.pointerMove(tile, { pointerType: 'mouse', clientX: 0, clientY: 50 });
  expect(parseFloat(tile.style.getPropertyValue('--tilt-y'))).toBe(-4);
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

it('stops logo parallax under Reduce Motion even if the tile is still tilting', () => {
  const css = readFileSync('src/routes/games/games-list.css', 'utf8');
  const motionOnly =
    css.match(/@media \(prefers-reduced-motion: no-preference\)\s*\{(?:[^{}]|\{[^{}]*\})*\}/)?.[0] ?? '';

  expect(motionOnly).toContain('--tilt-px');
  const remainingCss = css.replace(motionOnly, '');
  expect(remainingCss).not.toContain('--tilt-px');
  expect(remainingCss).toMatch(/\.game-cover \.game-logo\s*\{[^}]*transition: none/);
});

it('keeps the hover shadow when reduced motion prevents tilt', () => {
  const css = readFileSync('src/routes/games/games-responsive.css', 'utf8');

  // The games-screen selector outranks the resting shadow in games-list.css, which loads later.
  expect(css).toMatch(/\.games-screen \.game-tile:hover\s*\{[^}]*box-shadow:[^}]*var\(--shadow-color\)/);
});
