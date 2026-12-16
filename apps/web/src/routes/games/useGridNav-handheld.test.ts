import { act, renderHook } from '@testing-library/react';
import type { KeyboardEvent } from 'react';
import { expect, it, vi } from 'vitest';

import { useGridNav } from './useGridNav';

function key(name: string) {
  return { key: name, preventDefault: vi.fn() } as unknown as KeyboardEvent;
}

it('lets directional focus leave the grid at its boundary', () => {
  const { result } = renderHook(() =>
    useGridNav({
      count: 2,
      selectedIndex: null,
      columns: () => 2,
      onSelect: vi.fn(),
      onOpen: vi.fn(),
      onClose: vi.fn(),
    }),
  );
  const up = key('ArrowUp');
  act(() => result.current.onKeyDown(up));
  expect(up.preventDefault).not.toHaveBeenCalled();
});

it('focuses the first game when an initially empty library finishes loading', () => {
  const container = document.createElement('div');
  document.body.append(container);
  const props = { count: 0 };
  const containerRef = { current: container };
  const { rerender, unmount } = renderHook(() =>
    useGridNav({
      count: props.count,
      selectedIndex: null,
      columns: () => 1,
      onSelect: vi.fn(),
      onOpen: vi.fn(),
      onClose: vi.fn(),
      containerRef,
    }),
  );
  container.innerHTML = '<div role="gridcell"><button class="game-tile">Game</button></div>';
  props.count = 1;
  rerender();
  expect(container.querySelector('button')).toHaveFocus();
  unmount();
  container.remove();
});
