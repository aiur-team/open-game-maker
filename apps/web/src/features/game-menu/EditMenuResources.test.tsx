import { cleanup, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { afterEach, expect, it, vi } from 'vitest';

import { EditMenuResources } from './EditMenuResources';

vi.mock('../energy/api', () => ({ useEnergy: () => ({ data: undefined }) }));
afterEach(cleanup);

const play = { id: 'play', label: 'Play', icon: 'play', onSelect: vi.fn() };

// The editor renders the game's own Resources over itself; anywhere else that address is a blank page (#2158).
it.each([
  ['its editor', { gamePath: '/g/g1', play }, '/g/g1/resources?mode=edit&v=b_side'],
  ['a room the editor joined', { gamePath: '/g/g1', play: { ...play, disabled: true } }, '/settings/energy'],
  ['a game being played', { gamePath: '/g/g1' }, '/settings/energy'],
  ['no game', {}, '/settings/energy'],
])('from %s, Minerals and Gas open the page that exists there', (_from, props, href) => {
  render(
    <MemoryRouter initialEntries={['/g/g1?mode=edit&v=b_side']}>
      <EditMenuResources {...props} onClose={vi.fn()} />
    </MemoryRouter>,
  );
  expect(screen.getByRole('link', { name: 'Minerals –, Gas –' })).toHaveAttribute('href', href);
});
