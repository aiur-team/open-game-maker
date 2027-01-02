import { act, cleanup, renderHook } from '@testing-library/react';
import { MemoryRouter, useSearchParams } from 'react-router';
import { afterEach, expect, it } from 'vitest';

import type { EditorCategory } from '@ogm/contracts/browser';

import { ownLevelCategory, useOwnLevel } from './own-level';

afterEach(cleanup);

const categories = (view?: 'side') =>
  [
    { id: 'map', label: 'Map', icon: 'map', canvas: 'scene', subcategories: [{ id: 'all', kind: 'scenes', view }] },
    { id: 'feel', label: 'Feel', icon: 'gear', subcategories: [] },
    { id: 'level', label: 'Level', icon: 'map', canvas: 'level', subcategories: [] },
  ] as unknown as EditorCategory[];

function editor(gameId: string, view?: 'side', search = '?mode=edit&scene=road&rev=3') {
  const { result } = renderHook(
    () => {
      const [params] = useSearchParams();
      const open = useOwnLevel(gameId, categories(view), params.get('scene') ?? undefined);
      return { open, search: params.toString() };
    },
    { wrapper: ({ children }) => <MemoryRouter initialEntries={[`/g/game${search}`]}>{children}</MemoryRouter> },
  );
  return (category: string) => {
    act(() => result.current.open(category));
    return result.current.search;
  };
}

it('closes a level seen from the side for the game’s own one, and opens it again with the scenes', () => {
  const open = editor('side', 'side');
  expect(open('feel')).toBe('mode=edit&scene=road&rev=3');
  expect(open('level')).toBe('mode=edit');
  expect(ownLevelCategory('side'), 'for the editor that starts over with the game').toBe('level');
  expect(ownLevelCategory('side', 'road'), 'for a link to a scene').toBeUndefined();
  expect(open('feel')).toBe('mode=edit');
  /* The editor that came after it. */
  const next = editor('side', 'side', '?mode=edit');
  expect(next('map')).toBe('mode=edit&scene=road');
  expect(ownLevelCategory('side')).toBeUndefined();
});

it('leaves a scene that lies over the level open', () => {
  expect(editor('other')('level')).toBe('mode=edit&scene=road&rev=3');
  expect(ownLevelCategory('other')).toBeUndefined();
});
