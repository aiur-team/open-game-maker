import { act, renderHook } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router';
import { expect, it } from 'vitest';

import { useGoTo } from './go-to';

it('leaves the scene and the scenario before for the next, and keeps the rest of the address', () => {
  const { result } = renderHook(() => ({ go: useGoTo(), at: useLocation().search }), {
    wrapper: ({ children }) => (
      <MemoryRouter initialEntries={['/g/game?mode=edit&scene=cave&rev=4&branch=b']}>{children}</MemoryRouter>
    ),
  });
  act(() => result.current.go({ scenario: 'boss/last' }));
  expect(result.current.at).toBe('?mode=edit&branch=b&scenario=boss%2Flast');
  act(() => result.current.go({}));
  expect(result.current.at).toBe('?mode=edit&branch=b');
});
