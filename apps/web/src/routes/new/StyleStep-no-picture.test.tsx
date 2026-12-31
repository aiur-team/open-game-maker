import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';

import type { CatalogFamily } from './catalog';
import { StyleStep } from './StyleStep';

function set(id: string, label: string, thumbnailUrl: string | null): CatalogFamily['sets'][number] {
  const packs = [{ id: `${id}-pack`, name: `${label} pack`, thumbnailUrl, aiGenerated: false }];
  return { id, label, pickerFamilies: [], vendors: ['fixture'], traits: {}, packs };
}

/* Every set without a picture showed the same icon, so nobody could tell them apart (#3653). */
it('names a set that has no picture, on its tile and when opened', () => {
  const sets = [set('bare', 'Bare Woods', null), set('town', 'Pixel Town', '/town.png')];
  const families: CatalogFamily[] = [
    { id: 'pixel-art', label: 'Pixel art', views: ['iso'], creationChoice: true, packs: [], sets },
  ];
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { enabled: false } } })}>
      <StyleStep families={families} selected={[]} other={undefined} onOtherChange={vi.fn()} onSelect={vi.fn()} />
    </QueryClientProvider>,
  );
  fireEvent.click(screen.getByRole('button', { name: 'Pixel art' }));
  expect(screen.getByRole('button', { name: 'Bare Woods' })).toHaveTextContent('Bare Woods');
  expect(screen.getByRole('button', { name: 'Pixel Town' })).toHaveTextContent('');

  fireEvent.click(screen.getByRole('button', { name: 'Bare Woods' }));
  expect(screen.getByText('Bare Woods')).toBeVisible();
});
