import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { CatalogFamily, CatalogSet } from './catalog';
import { StyleStep } from './StyleStep';

afterEach(cleanup);

function set(id: string, label: string, thumbnailUrl: string | null, more: Partial<CatalogSet> = {}): CatalogSet {
  return {
    id,
    label,
    pickerFamilies: [],
    vendors: ['fixture'],
    traits: {},
    packs: [{ id: `${id}-pack`, name: `${label} pack`, thumbnailUrl, aiGenerated: false }],
    ...more,
  };
}

function openPixelArt(...sets: CatalogSet[]) {
  const families: CatalogFamily[] = [
    { id: 'pixel-art', label: 'Pixel art', views: ['side'], creationChoice: true, packs: [], sets },
  ];
  render(
    <QueryClientProvider client={new QueryClient()}>
      <StyleStep families={families} selected={[]} other={undefined} onOtherChange={vi.fn()} onSelect={vi.fn()} />
    </QueryClientProvider>,
  );
  fireEvent.click(screen.getByRole('button', { name: 'Pixel art' }));
}

const tile = (name: string) => screen.getByRole('button', { name });
const image = (element: HTMLElement) => element.querySelector('img');

describe('pack pictures on Look (#3653)', () => {
  it('names a pack that has no picture, on its tile and in its preview', () => {
    openPixelArt(set('town', 'Town', null), set('farm', 'Farm', '/farm.png'));
    expect(within(tile('Town')).getByText('Town')).toBeVisible();
    expect(within(tile('Town')).getByText('No picture')).toBeVisible();

    fireEvent.click(tile('Town'));
    const preview = screen.getByRole('region', { name: 'Town' });
    expect(within(preview).getByText('Town')).toBeVisible();
    expect(within(preview).getByText('No picture')).toBeVisible();
  });

  it('says a picture is loading until it has loaded, then shows only the picture', () => {
    openPixelArt(set('town', 'Town', '/town.png'), set('farm', 'Farm', '/farm.png'));
    expect(within(tile('Town')).getByText('Loading…')).toBeVisible();

    fireEvent.load(image(tile('Town'))!);
    expect(tile('Town')).toHaveTextContent('');
    expect(image(tile('Town'))).toHaveAttribute('src', '/town.png');
    expect(within(tile('Farm')).getByText('Loading…')).toBeVisible();
  });

  it('names the pack when its picture fails to load', () => {
    openPixelArt(set('town', 'Town', '/town.png'), set('farm', 'Farm', '/farm.png'));
    fireEvent.error(image(tile('Town'))!);
    expect(image(tile('Town'))).toBeNull();
    expect(within(tile('Town')).getByText('No picture')).toBeVisible();

    fireEvent.click(tile('Farm'));
    fireEvent.error(screen.getByRole('img', { name: 'Farm preview' }));
    expect(within(screen.getByRole('region', { name: 'Farm' })).getByText('No picture')).toBeVisible();
  });

  it('keeps a showcase scene loading while its video can still play, then says it has no picture', () => {
    openPixelArt(
      set('town', 'Town', null, {
        showcase: { tileVideoUrl: '/town.mp4', stops: [{ id: 'market', label: 'Market', startSeconds: 0 }] },
      }),
    );
    const video = screen.getByLabelText('Diorama preview');
    const track = video.closest<HTMLElement>('.new-style-track')!;
    expect(within(track).getByText('Loading…')).toBeVisible();
    fireEvent.canPlay(video);
    expect(track).toHaveTextContent('');
    fireEvent.error(video);
    expect(within(track).getByText('Market')).toBeVisible();
    expect(within(track).getByText('No picture')).toBeVisible();
  });
});
