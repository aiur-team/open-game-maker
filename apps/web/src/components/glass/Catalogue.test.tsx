import { render, screen } from '@testing-library/react';
import { StrictMode } from 'react';
import { describe, expect, it } from 'vitest';
import { CatalogueChip, CatalogueTileImage, CatalogueWaveform, LicenceBadge, UsedInBadge } from './Catalogue';

describe('catalogue components', () => {
  it('releases an old image request on replacement and unmount, including StrictMode replay', () => {
    const tile = (image?: string) => (
      <StrictMode>{image ? <CatalogueTileImage key={image} src={image} /> : null}</StrictMode>
    );
    const { container, rerender, unmount } = render(tile('/first.png'));
    const first = container.querySelector('img')!;
    expect(first).toHaveAttribute('src', '/first.png');
    expect(first).toHaveAttribute('loading', 'lazy');
    rerender(tile('/second.png'));
    const second = container.querySelector('img')!;
    expect(first).not.toHaveAttribute('src');
    expect(second).toHaveAttribute('src', '/second.png');
    rerender(tile());
    expect(second).not.toHaveAttribute('src');
    rerender(tile('/third.png'));
    const third = container.querySelector('img')!;
    expect(third).toHaveAttribute('src', '/third.png');
    unmount();
    expect(third).not.toHaveAttribute('src');
  });

  it('says what a licence allows, where an asset is used and which filter is on', () => {
    render(
      <>
        <LicenceBadge kind="CC0" />
        <LicenceBadge kind="NoAI" />
        <UsedInBadge count={2} />
        <UsedInBadge count={2} unit="place" />
        <CatalogueChip selected>Models</CatalogueChip>
      </>,
    );
    expect(screen.getByLabelText('CC0, free to use')).toBeVisible();
    expect(screen.getByLabelText('No AI reference or vision input')).toBeVisible();
    expect(screen.getByLabelText('Used in 2 games')).toBeVisible();
    expect(screen.getByLabelText('Used in 2 places')).toBeVisible();
    expect(screen.getByRole('button', { name: 'Models' })).toHaveAttribute('aria-pressed', 'true');
  });

  it('fills a waveform up to where a track has played, and draws a flat line without peaks', () => {
    const { container, rerender } = render(<CatalogueWaveform peaks={[0.1, 0.9]} progress={0.4} />);
    const wave = container.querySelector('.catalogue-waveform')!;
    expect(wave.querySelectorAll('path')).toHaveLength(2);
    expect(wave.querySelector('rect')).toHaveAttribute('width', '40');
    rerender(<CatalogueWaveform peaks={[]} progress={0.75} />);
    expect(wave.querySelector('rect')).toHaveAttribute('width', '75');
    expect(wave.querySelector('.catalogue-waveform-base')).toHaveAttribute('d', 'M0 25H100');
  });

  it('draws every peak as one bar over the whole width, up to 50 of them', () => {
    const bars = (count: number) => {
      const { container } = render(<CatalogueWaveform peaks={Array.from({ length: count }, () => 0.5)} />);
      const drawn = container.querySelector('.catalogue-waveform-base')!.getAttribute('d')!;
      return drawn
        .split('M')
        .slice(1)
        .map((bar) => Number(bar.split(' ')[0]));
    };
    for (const [count, expected] of [
      [44, 44],
      [50, 50],
      [400, 50],
    ] as const) {
      const at = bars(count);
      expect(at).toHaveLength(expected);
      expect([at[0], at.at(-1)]).toEqual([1, 99]);
    }
  });
});
