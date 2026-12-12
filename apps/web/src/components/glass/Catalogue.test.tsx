import { fireEvent, render, screen } from '@testing-library/react';
import { StrictMode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { AssetTile, CatalogueChip, LicenceBadge } from './Catalogue';

describe('catalogue components', () => {
  it('releases an old image request on replacement and unmount, including StrictMode replay', () => {
    const tile = (image: string) => (
      <StrictMode>
        <AssetTile title="Knight" pack="KayKit" image={image} licence="CC0" />
      </StrictMode>
    );
    const { container, rerender, unmount } = render(tile('/first.png'));
    const first = container.querySelector('img')!;
    expect(first).toHaveAttribute('src', '/first.png');
    expect(first).toHaveAttribute('loading', 'lazy');
    rerender(tile('/second.png'));
    const second = container.querySelector('img')!;
    expect(first).not.toHaveAttribute('src');
    expect(second).toHaveAttribute('src', '/second.png');
    rerender(
      <StrictMode>
        <AssetTile
          title="Knight"
          pack="KayKit"
          image="/second.png"
          licence="CC0"
          waveform={{ peaks: [0.5], progress: 0 }}
        />
      </StrictMode>,
    );
    expect(second).not.toHaveAttribute('src');
    expect(container.querySelector('.catalogue-waveform')).not.toBeNull();
    rerender(tile('/third.png'));
    const third = container.querySelector('img')!;
    expect(third).toHaveAttribute('src', '/third.png');
    unmount();
    expect(third).not.toHaveAttribute('src');
  });

  it('names a tile and exposes its licence', () => {
    render(<AssetTile title="Knight" pack="KayKit" image="/knight.png" licence="CC0" usedInCount={2} />);
    expect(screen.getByRole('button', { name: 'Knight, KayKit' })).toBeVisible();
    expect(screen.getByLabelText('CC0, free to use')).toBeVisible();
    expect(screen.getByLabelText('Used in 2 games')).toBeVisible();
  }, 30_000);
  it('exposes restricted use and filter state', () => {
    render(
      <>
        <LicenceBadge kind="NoAI" />
        <CatalogueChip selected>Models</CatalogueChip>
      </>,
    );
    expect(screen.getByLabelText('No AI reference or vision input')).toBeVisible();
    expect(screen.getByRole('button', { name: 'Models' })).toHaveAttribute('aria-pressed', 'true');
  }, 30_000);
  it('names used places and marks an already allowed asset', () => {
    render(
      <AssetTile
        title="Knight"
        pack="KayKit"
        licence="CC0"
        usedInCount={2}
        usedInUnit="place"
        selectionMarker="allowed"
      />,
    );
    expect(screen.getByLabelText('Used in 2 places')).toBeVisible();
    expect(screen.getByLabelText('Already allowed')).toBeVisible();
  }, 30_000);
});

it('renders each audio waveform, playback progress and a separate play control', async () => {
  const { AudioAssetTile } = await import('./Catalogue');
  const play = vi.fn();
  const { container, rerender } = render(
    <AudioAssetTile
      title="Rain"
      pack="Nature"
      kind="sfx"
      licence="In-game"
      peaks={[0.1, 0.9]}
      progress={0.4}
      onPlay={play}
    />,
  );
  const wave = container.querySelector('.catalogue-waveform')!;
  expect(wave.querySelectorAll('path')).toHaveLength(2);
  expect(wave.querySelector('rect')).toHaveAttribute('width', '40');
  expect(screen.getByLabelText('Allowed in games')).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Play Rain' }));
  expect(play).toHaveBeenCalledOnce();
  rerender(
    <AudioAssetTile
      title="Rain"
      pack="Nature"
      kind="sfx"
      licence="In-game"
      peaks={[]}
      playing
      progress={0.75}
      onPlay={play}
    />,
  );
  expect(wave.querySelector('rect')).toHaveAttribute('width', '75');
  expect(screen.getByRole('button', { name: 'Pause Rain' })).toBeVisible();
  expect(wave.querySelector('.catalogue-waveform-base')).toHaveAttribute('d', 'M0 25H100');
  expect(container.querySelector('.catalogue-image-fallback')).toBeNull();
});
