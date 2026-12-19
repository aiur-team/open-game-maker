import { readFileSync } from 'node:fs';

import { render } from '@testing-library/react';
import { expect, it, vi } from 'vitest';

import { GlassAssetCount, GlassSummaryRow, GlassSummaryRows } from '.';

const board = new DOMParser().parseFromString(
  readFileSync('../../docs/design/ux-canvas/project/NgSummary.dc.html', 'utf8'),
  'text/html',
);

/** Class, label, drawing and text of each element, so `a` and `button` or `<path/>` and `<path></path>` compare equal. */
function parts(elements: Iterable<Element>) {
  return [...elements].map((element) => [
    element.className,
    [...element.querySelectorAll('svg, span, b, img')].map((part) =>
      part.tagName === 'svg'
        ? [part.getAttribute('viewBox'), part.getAttribute('width'), part.getAttribute('stroke-width'), part.innerHTML]
        : [part.tagName, part.className, part.getAttribute('aria-label'), part.textContent],
    ),
  ]);
}

it('draws the count tiles with the NgSummary markup and glyphs', () => {
  const tiles = [...board.querySelectorAll('.cnt-t')];
  const icons = ['sprite', 'map', 'animation', 'model', 'music', 'sfx'] as const;
  const { container } = render(
    tiles.map((tile, index) => (
      <GlassAssetCount
        key={index}
        icon={icons[index]!}
        label={tile.getAttribute('aria-label')!.split(':')[0]!}
        count={Number(tile.textContent)}
      />
    )),
  );
  expect(tiles).toHaveLength(6);
  expect(parts(container.querySelectorAll('.cnt-t'))).toEqual(parts(tiles));
});

it('draws both groups of rows with the NgSummary markup and glyphs', () => {
  const rows = [...board.querySelectorAll('.srow')];
  // The board's `mdl` image class has no rule for these rows.
  board.querySelector('.srow img.mdl')!.className = '';
  const group = (choice: 'want' | 'avoid') => {
    const own = rows.filter((row) => row.classList.contains('no') === (choice === 'avoid'));
    return (
      <GlassSummaryRows choice={choice} count={own.length}>
        {own.map((row, index) => (
          <GlassSummaryRow
            key={index}
            choice={choice}
            title={row.querySelector('.t')!.textContent!}
            detail={row.querySelector('.s')!.textContent!}
            image="/art.png"
            pixel={!!row.querySelector('img.px')}
            usedInCount={Number(row.querySelector('.ngames')?.textContent ?? 0)}
            onEdit={vi.fn()}
          />
        ))}
      </GlassSummaryRows>
    );
  };
  const { container } = render(
    <>
      {group('want')}
      {group('avoid')}
    </>,
  );
  expect(rows).toHaveLength(7);
  expect(parts(container.querySelectorAll('.srow'))).toEqual(parts(rows));
  expect(parts(container.querySelectorAll('.rows > .lbl'))).toEqual(parts(board.querySelectorAll('.rows > .lbl')));
  expect([...container.querySelectorAll('.lbl')].map(({ textContent }) => textContent)).toEqual(['4', '3']);
});
