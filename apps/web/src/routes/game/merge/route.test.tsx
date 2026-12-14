import { render, screen } from '@testing-library/react';
import { MemoryRouter, Outlet, Route, Routes } from 'react-router';
import { describe, expect, it, vi } from 'vitest';

vi.mock('./MergeScreen', () => ({ MergeScreen: () => <div>Merge mounted</div> }));

import { mergeRoute } from './route';

describe('merge route', () => {
  it('does not mount the write-capable merge screen for a read-only viewer', () => {
    render(
      <MemoryRouter initialEntries={['/g/game/merge?source=a&target=b']}>
        <Routes>
          <Route path="/g/:gameId" element={<Outlet context={{ readOnly: true }} />}>
            <Route {...mergeRoute} />
          </Route>
        </Routes>
      </MemoryRouter>,
    );
    expect(screen.queryByText('Merge mounted')).toBeNull();
  });
});
