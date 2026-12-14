import { render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router';
import { it, expect } from 'vitest';
import { route } from './route';

it('preserves the filters in a catalogue link', async () => {
  function Destination() {
    return <p>{useLocation().search}</p>;
  }
  render(
    <MemoryRouter initialEntries={['/catalogue?kind=music&q=dungeon']}>
      <Routes>
        <Route path="/catalogue" element={route.element} />
        <Route path="/all/catalogue" element={<Destination />} />
      </Routes>
    </MemoryRouter>,
  );
  expect(await screen.findByText('?kind=music&q=dungeon')).toBeInTheDocument();
});
