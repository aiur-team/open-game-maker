// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react';
import type { ReactNode } from 'react';
import { MemoryRouter, useLocation } from 'react-router';
import { afterEach, expect, it } from 'vitest';
import { useMapNavigation } from './use-map-navigation';

afterEach(cleanup);

it('closes Map without losing the selected scene for other panels', () => {
  const search = '?mode=edit&scene=cellar&rev=3';
  const { result } = renderHook(() => ({ navigation: useMapNavigation('game'), search: useLocation().search }), {
    wrapper: ({ children }: { children: ReactNode }) => (
      <MemoryRouter initialEntries={[`/g/game${search}`]}>{children}</MemoryRouter>
    ),
  });
  expect(result.current.navigation.scene).toBe('cellar');
  act(() => result.current.navigation.close());
  expect(result.current.navigation.scene).toBeNull();
  expect(result.current.search).toBe(search);
  act(() => result.current.navigation.sceneOpened());
  expect(result.current.navigation.scene).toBe('cellar');
});

it('opens a saved map copy without replacing the running scenario', () => {
  const search = '?mode=edit&scene=cellar&rev=3&scenario=cellar-at-night';
  const { result } = renderHook(() => ({ navigation: useMapNavigation('game'), search: useLocation().search }), {
    wrapper: ({ children }: { children: ReactNode }) => (
      <MemoryRouter initialEntries={[`/g/game${search}`]}>{children}</MemoryRouter>
    ),
  });

  act(() => result.current.navigation.saved('cellar-copy', true));

  expect(result.current.navigation.scene).toBe('cellar-copy');
  expect(result.current.search).toBe('?mode=edit&scene=cellar-copy&scenario=cellar-at-night');
});
