import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { BrowserCategoryCard } from './AssetBrowserCards';
import { GlassAssetBrowser } from './GlassAssetBrowser';

// Kevin 2026-12-11 (#2538): "I want there to always be the sound wave."
it('loads the wave of an audio category that came without one', async () => {
  const loadWaveform = vi.fn().mockResolvedValue({ peaks: [0.2, 0.7, 0.5] });
  render(
    <GlassAssetBrowser
      breadcrumbs={[{ id: 'audio', label: 'Audio', onClick: vi.fn() }]}
      categories={[
        { id: 'jazz', label: 'Jazz', count: 46, audio: { waveformUrl: '/jazz-peaks.json' }, onClick: vi.fn() },
      ]}
      selected={[]}
      onToggle={vi.fn()}
      onClear={vi.fn()}
      loadWaveform={loadWaveform}
    />,
  );
  const wave = screen.getByRole('button', { name: 'Jazz, 46 assets' }).querySelector('.asset-browser-category-wave')!;
  const flat = 'M0 25H100';
  expect(wave.querySelector('path')).toHaveAttribute('d', flat);
  await waitFor(() => expect(wave.querySelector('.catalogue-waveform-base')).not.toHaveAttribute('d', flat));
  expect(loadWaveform).toHaveBeenCalledWith('/jazz-peaks.json', expect.anything());
});

it('retries the next pack image when a scene or sample cannot load', () => {
  render(
    <BrowserCategoryCard
      category={{
        id: 'goblin',
        label: 'Goblin',
        count: 2,
        thumb: { src: '/scene.png' },
        images: [{ src: '/broken.png' }, { src: '/working.png' }],
        onClick: vi.fn(),
      }}
      onOpen={vi.fn()}
      onReview={vi.fn()}
    />,
  );
  const card = screen.getByRole('button', { name: 'Goblin, 2 assets' });
  expect(card).toHaveClass('catalogue-tile');
  expect(card.querySelector('img')).toHaveAttribute('src', '/scene.png');
  fireEvent.error(card.querySelector('img')!);
  expect(card.querySelector('img')).toHaveAttribute('src', '/broken.png');
  fireEvent.error(card.querySelector('img')!);
  expect(card.querySelector('img')).toHaveAttribute('src', '/working.png');
});

it('retries a failed generated cover after fresh thumbnail metadata arrives', () => {
  const category = {
    id: 'goblin',
    label: 'Goblin',
    count: 2,
    thumbnail: { src: '/generated.webp' },
    thumbnailRevision: 1,
    images: [{ src: '/sample.png' }],
    onClick: vi.fn(),
  };
  const browser = (revision: number) => (
    <BrowserCategoryCard category={{ ...category, thumbnailRevision: revision }} onOpen={vi.fn()} onReview={vi.fn()} />
  );
  const { rerender } = render(browser(1));
  const card = screen.getByRole('button', { name: 'Goblin, 2 assets' });
  fireEvent.error(card.querySelector('img')!);
  expect(card.querySelector('img')).toHaveAttribute('src', '/sample.png');
  rerender(browser(2));
  expect(card.querySelector('img')).toHaveAttribute('src', '/generated.webp');
});

it('ignores an old cover error after its metadata was refreshed', () => {
  const browser = (revision: number) => (
    <BrowserCategoryCard
      category={{
        id: 'goblin',
        label: 'Goblin',
        count: 1,
        thumbnail: { src: '/generated.webp' },
        thumbnailRevision: revision,
        images: [{ src: '/sample.png' }],
        onClick: vi.fn(),
      }}
      onOpen={vi.fn()}
      onReview={vi.fn()}
    />
  );
  const { rerender } = render(browser(1));
  const card = screen.getByRole('button', { name: 'Goblin, 1 assets' });
  const oldImage = card.querySelector('img')!;
  rerender(browser(2));
  expect(card.querySelector('img')).not.toBe(oldImage);
  fireEvent.error(oldImage);
  expect(card.querySelector('img')).toHaveAttribute('src', '/generated.webp');
});

it('retries failed sample art after the catalogue refreshes', () => {
  const browser = (revision: number) => (
    <BrowserCategoryCard
      category={{
        id: 'goblin',
        label: 'Goblin',
        count: 1,
        thumbnailRevision: revision,
        images: [{ src: '/sample.png' }],
        onClick: vi.fn(),
      }}
      onOpen={vi.fn()}
      onReview={vi.fn()}
    />
  );
  const { rerender } = render(browser(1));
  const card = screen.getByRole('button', { name: 'Goblin, 1 assets' });
  fireEvent.error(card.querySelector('img')!);
  expect(card.querySelector('img')).toBeNull();
  rerender(browser(2));
  expect(card.querySelector('img')).toHaveAttribute('src', '/sample.png');
});
