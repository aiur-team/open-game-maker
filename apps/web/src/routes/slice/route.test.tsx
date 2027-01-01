import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router';
import { expect, it, vi } from 'vitest';

import { route } from './route';

vi.mock('./SliceScreen', () => ({
  SliceScreen: ({ onPlay }: { onPlay: () => void }) => <button onClick={onPlay}>Play slice</button>,
}));

function Destination() {
  const location = useLocation();
  return <div>{location.pathname + location.search}</div>;
}

it('opens a standalone slice in the game shell with its build and scenario intact', async () => {
  render(
    <MemoryRouter initialEntries={['/g/g_goblin/play?build=b1&scenario=pursuit%2Fdoorway&seed=7&room=untrusted']}>
      <Routes>
        <Route path={route.path} element={route.element} />
        <Route path="/g/:gameId" element={<Destination />} />
      </Routes>
    </MemoryRouter>,
  );
  fireEvent.click(await screen.findByRole('button', { name: 'Play slice' }));
  expect(
    await screen.findByText('/g/g_goblin?build=b1&scenario=pursuit%2Fdoorway&seed=7&mode=play&slice=1'),
  ).toBeTruthy();
});
