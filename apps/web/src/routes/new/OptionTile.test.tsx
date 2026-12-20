import { readFileSync } from 'node:fs';

import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';

import { STATIC_STEPS } from './options';
import { OptionTile } from './OptionTile';
import { GlassBoardOption } from '../../components/glass';
import { pointTarget } from '../../features/chat-bar/point';

/** Each tile's label and drawing, parsed so `<path/>` and `<path></path>` compare equal. */
function tiles(root: ParentNode) {
  return [...root.querySelectorAll('button.qt')].map((tile) => {
    const svg = tile.querySelector(':scope > svg')!;
    const { viewBox, width, height, stroke } = Object.fromEntries([...svg.attributes].map((a) => [a.name, a.value]));
    return [tile.textContent!.trim(), svg.innerHTML, viewBox, width, height, stroke, svg.getAttribute('stroke-width')];
  });
}

it.each([
  ['vibe', 'NgVibe'],
  ['world', 'NgWorld'],
  ['players', 'NgPlayers'],
] as const)('draws every %s option with the markup and glyph of the %s board', (step, board) => {
  const html = readFileSync(`../../docs/design/ux-canvas/project/${board}.dc.html`, 'utf8');
  const expected = tiles(new DOMParser().parseFromString(html, 'text/html'));
  const { container } = render(
    <>
      {STATIC_STEPS[step].options.map((option) => (
        <OptionTile key={option.id} {...option} tall={step === 'players'} pressed={false} onToggle={vi.fn()} />
      ))}
      <GlassBoardOption label="Other" icon="ng-other" tall={step === 'players'} />
    </>,
  );
  expect(tiles(container)).toEqual(expected);
});

it('keeps an option at the limit focusable but inert', () => {
  const onClick = vi.fn();
  render(<GlassBoardOption label="Castle" icon="ng-castle" aria-disabled onClick={onClick} />);
  const tile = screen.getByRole('button', { name: 'Castle' });
  expect(pointTarget(tile.querySelector('svg')!)).toEqual({ element: tile, component: 'GlassBoardOption' });
  fireEvent.click(tile);
  expect(onClick).not.toHaveBeenCalled();
  expect(tile).toHaveAttribute('aria-pressed', 'false');
});
