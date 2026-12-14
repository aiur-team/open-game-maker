import { act, renderHook } from '@testing-library/react';
import type { KeyboardEvent } from 'react';
import { describe, expect, it, vi } from 'vitest';

import { measureGridColumns, useGridNav } from './useGridNav';

function key(name: string) {
  return { key: name, preventDefault: vi.fn() } as unknown as KeyboardEvent;
}

describe('useGridNav', () => {
  // The cog's publish and roll back dialogs are portaled: Enter on their button must not open a game underneath.
  it('ignores keys from outside the grid element', () => {
    const onSelect = vi.fn();
    const { result } = renderHook(() =>
      useGridNav({ count: 3, selectedIndex: null, columns: () => 3, onSelect, onOpen: vi.fn(), onClose: vi.fn() }),
    );
    const event = {
      ...key('Enter'),
      target: document.createElement('button'),
      currentTarget: document.createElement('div'),
    };
    act(() => result.current.onKeyDown(event as unknown as KeyboardEvent));
    expect(onSelect).not.toHaveBeenCalled();
    expect(event.preventDefault).not.toHaveBeenCalled();
  });

  it('counts grid tracks even when the selected cell spans the first row', () => {
    const container = document.createElement('div');
    container.style.gridTemplateColumns = '320px 320px 320px';
    container.innerHTML = '<div role="gridcell" class="is-selected"></div><div role="gridcell"></div>';
    expect(measureGridColumns(container)).toBe(3);
  });

  it('keeps an unselected tile in the tab order while a spotlight is open', () => {
    const { result } = renderHook(() =>
      useGridNav({
        count: 3,
        selectedIndex: 0,
        columns: () => 3,
        onSelect: vi.fn(),
        onOpen: vi.fn(),
        onClose: vi.fn(),
      }),
    );
    expect(result.current.tabIndexFor(1)).toBe(0);
  });

  // A dialog opened from a game's cog is portalled out of the list; its Enter must not launch the game.
  it('ignores keys from outside the list’s own DOM', () => {
    const onOpen = vi.fn();
    const { result } = renderHook(() =>
      useGridNav({ count: 1, selectedIndex: 0, columns: () => 1, onSelect: vi.fn(), onOpen, onClose: vi.fn() }),
    );
    const list = document.createElement('div');
    const enter = (target: Node) =>
      ({ key: 'Enter', target, currentTarget: list, preventDefault: vi.fn() }) as unknown as KeyboardEvent;
    act(() => result.current.onKeyDown(enter(document.createElement('button'))));
    expect(onOpen).not.toHaveBeenCalled();
    act(() => result.current.onKeyDown(enter(list.appendChild(document.createElement('button')))));
    expect(onOpen).toHaveBeenCalledOnce();
  });

  it('does not move keyboard focus into the inert selected tile', () => {
    const onOpen = vi.fn();
    const { result } = renderHook(() =>
      useGridNav({
        count: 3,
        selectedIndex: 0,
        columns: () => 3,
        onSelect: vi.fn(),
        onOpen,
        onClose: vi.fn(),
      }),
    );
    act(() => result.current.focusAt(1));
    act(() => result.current.onKeyDown(key('ArrowLeft')));
    expect(result.current.focused).toBe(1);
    act(() => result.current.onKeyDown(key('Enter')));
    expect(onOpen).not.toHaveBeenCalled();
  });

  it('moves one tile horizontally and one measured row vertically', () => {
    const { result } = renderHook(() =>
      useGridNav({
        count: 7,
        selectedIndex: null,
        columns: () => 3,
        onSelect: vi.fn(),
        onOpen: vi.fn(),
        onClose: vi.fn(),
      }),
    );

    act(() => result.current.focusAt(0));
    act(() => result.current.onKeyDown(key('ArrowRight')));
    expect(result.current.focused).toBe(1);

    act(() => result.current.onKeyDown(key('ArrowDown')));
    expect(result.current.focused).toBe(4);

    act(() => result.current.focusAt(5));
    act(() => result.current.onKeyDown(key('ArrowDown')));
    expect(result.current.focused).toBe(5);

    act(() => result.current.onKeyDown(key('Home')));
    expect(result.current.focused).toBe(0);

    act(() => result.current.onKeyDown(key('End')));
    expect(result.current.focused).toBe(6);
  });

  it('selects on Enter, opens an already selected tile, and closes on Escape', () => {
    const onSelect = vi.fn();
    const onOpen = vi.fn();
    const onClose = vi.fn();
    const props = { selectedIndex: null as number | null };
    const { result, rerender } = renderHook(() =>
      useGridNav({
        count: 4,
        selectedIndex: props.selectedIndex,
        columns: () => 2,
        onSelect,
        onOpen,
        onClose,
      }),
    );

    act(() => result.current.focusAt(2));
    act(() => result.current.onKeyDown(key('Enter')));
    expect(onSelect).toHaveBeenCalledWith(2);

    props.selectedIndex = 2;
    rerender();
    act(() => result.current.onKeyDown(key('Enter')));
    expect(onOpen).toHaveBeenCalledWith(2);

    act(() => result.current.onKeyDown(key('Escape')));
    expect(onClose).toHaveBeenCalledOnce();
  });

  it('focuses the first available tile on arrival without scrolling, then scrolls to later tiles', () => {
    const container = document.createElement('div');
    container.innerHTML =
      '<div role="gridcell"><button class="game-tile"></button></div><div role="gridcell"><button class="game-tile"></button></div>';
    document.body.append(container);
    const tiles = [...container.querySelectorAll<HTMLButtonElement>('.game-tile')];
    const focus = tiles.map((tile) => vi.spyOn(tile, 'focus'));
    const { result } = renderHook(() =>
      useGridNav({
        count: 2,
        selectedIndex: null,
        columns: () => 2,
        onSelect: vi.fn(),
        onOpen: vi.fn(),
        onClose: vi.fn(),
        containerRef: { current: container },
      }),
    );

    // a short phone screen: scrolling to the tile carried the spotlight's first decision off the top (#629)
    expect(focus[0]).toHaveBeenCalledWith({ preventScroll: true });
    act(() => result.current.onKeyDown(key('ArrowRight')));
    expect(focus[1]).toHaveBeenCalledWith({ preventScroll: false });
    container.remove();
  });
});
