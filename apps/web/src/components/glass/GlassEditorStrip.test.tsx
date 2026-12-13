import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { expect, it, vi } from 'vitest';

import { initFocus } from '../../lib/input';
import { ZONE_EVENT } from '../../lib/input/gamepad';
import { GlassEditorStrip } from './GlassEditorStrip';

it('gives scene and asset thumbnails independent actions and accessible names', () => {
  const openScene = vi.fn();
  const selectAsset = vi.fn();
  render(
    <GlassEditorStrip
      items={[
        { id: 'scene:cave', label: 'Cave', thumbnail: '/cave.png', pressed: true, onSelect: openScene },
        { id: 'asset:stairs', label: 'Stairs', fallback: 'S', pressed: false, onSelect: selectAsset },
      ]}
      onSearch={vi.fn()}
    />,
  );

  const strip = within(screen.getByRole('group', { name: 'Scenes and assets' }));
  const cave = strip.getByRole('button', { name: 'Cave', pressed: true });
  const stairs = strip.getByRole('button', { name: 'Stairs', pressed: false });
  expect(cave.querySelector('img')).toHaveAttribute('src', '/cave.png');
  expect(stairs).toHaveTextContent('S');

  fireEvent.click(cave);
  fireEvent.click(stairs);
  expect(openScene).toHaveBeenCalledTimes(1);
  expect(selectAsset).toHaveBeenCalledTimes(1);
});

it('offers asset search even before the strip has thumbnails', () => {
  const onSearch = vi.fn();
  const { rerender } = render(<GlassEditorStrip items={[]} onSearch={onSearch} searchExpanded={false} />);
  const search = screen.getByRole('button', { name: 'Search assets', expanded: false });
  expect(search).toHaveAttribute('aria-haspopup', 'dialog');
  fireEvent.click(search);
  expect(onSearch).toHaveBeenCalledTimes(1);

  rerender(<GlassEditorStrip items={[]} onSearch={onSearch} searchExpanded />);
  expect(screen.getByRole('button', { name: 'Search assets', expanded: true })).toBe(search);
});

it('keeps a tile usable if its thumbnail fails and retries a replacement image', () => {
  const onSelect = vi.fn();
  const item = { id: 'cave', label: 'Cave', fallback: 'C', onSelect };
  const strip = (thumbnail: string) => <GlassEditorStrip items={[{ ...item, thumbnail }]} onSearch={vi.fn()} />;
  const { rerender } = render(strip('/missing.png'));
  const tile = screen.getByRole('button', { name: 'Cave' });
  const image = tile.querySelector('img')!;

  fireEvent.error(image);
  expect(image).toHaveAttribute('hidden');
  expect(tile).toHaveTextContent('C');
  fireEvent.click(tile);
  expect(onSelect).toHaveBeenCalledTimes(1);

  rerender(strip('/cave.png'));
  expect(tile.querySelector('img')).not.toHaveAttribute('hidden');
  expect(tile.querySelector('img')).toHaveAttribute('src', '/cave.png');
});

it('lets the controller reach search when the strip has no thumbnails', () => {
  initFocus();
  render(<GlassEditorStrip items={[]} onSearch={vi.fn()} />);

  act(() => {
    window.dispatchEvent(new CustomEvent(ZONE_EVENT, { detail: 'next' }));
  });

  expect(screen.getByRole('button', { name: 'Search assets' })).toHaveFocus();
});

it('scrolls the thumbnails with a mouse wheel and keeps search outside the scrolling group', () => {
  render(
    <GlassEditorStrip
      items={Array.from({ length: 5 }, (_, i) => ({ id: String(i), label: `Asset ${i}`, onSelect: vi.fn() }))}
      onSearch={vi.fn()}
    />,
  );
  const thumbnails = screen.getByRole('group', { name: 'Scenes and assets' });
  fireEvent.wheel(thumbnails, { deltaY: 64 });
  expect(thumbnails.scrollLeft).toBe(64);
  expect(thumbnails).not.toContainElement(screen.getByRole('button', { name: 'Search assets' }));
});

it('reveals the active scene when the strip becomes visible without following pressed assets', () => {
  let resize!: ResizeObserverCallback;
  const observe = vi.fn();
  const disconnect = vi.fn();
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe = observe;
      disconnect = disconnect;

      constructor(callback: ResizeObserverCallback) {
        resize = callback;
      }
    },
  );
  vi.stubGlobal('matchMedia', () => ({ matches: true }));
  try {
    const strip = (revealItemId?: string, assetPressed = false) => (
      <GlassEditorStrip
        items={[
          { id: 'scene:forest', label: 'Forest', onSelect: vi.fn() },
          { id: 'scene:cave', label: 'Cave', onSelect: vi.fn() },
          { id: 'asset:stairs', label: 'Stairs', pressed: assetPressed, onSelect: vi.fn() },
        ]}
        onSearch={vi.fn()}
        revealItemId={revealItemId}
      />
    );
    const { rerender } = render(strip());
    const thumbnails = screen.getByRole('group', { name: 'Scenes and assets' });
    const cave = screen.getByRole('button', { name: 'Cave' });
    const stairs = screen.getByRole('button', { name: 'Stairs' });
    const forest = screen.getByRole('button', { name: 'Forest' });
    cave.scrollIntoView = vi.fn();
    stairs.scrollIntoView = vi.fn();
    forest.scrollIntoView = vi.fn();

    rerender(strip('scene:cave'));
    expect(observe).toHaveBeenCalledWith(thumbnails);
    expect(cave.scrollIntoView).not.toHaveBeenCalled();
    Object.defineProperty(thumbnails, 'clientWidth', { value: 280 });
    act(() => resize([], {} as ResizeObserver));
    expect(cave.scrollIntoView).toHaveBeenCalledWith({ block: 'nearest', inline: 'nearest', behavior: 'instant' });
    expect(disconnect).toHaveBeenCalledOnce();

    rerender(strip('scene:cave', true));
    expect(cave.scrollIntoView).toHaveBeenCalledOnce();
    expect(stairs.scrollIntoView).not.toHaveBeenCalled();
    rerender(strip('scene:forest', true));
    expect(forest.scrollIntoView).toHaveBeenCalledOnce();
  } finally {
    vi.unstubAllGlobals();
  }
});
