import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import { useFontPreview } from './useFontPreview';

const originalFonts = Object.getOwnPropertyDescriptor(document, 'fonts');
afterEach(() => {
  vi.unstubAllGlobals();
  if (originalFonts) Object.defineProperty(document, 'fonts', originalFonts);
  else Reflect.deleteProperty(document, 'fonts');
});

it('loads an owned face for preview and removes it when the choice changes', async () => {
  const add = vi.fn();
  const remove = vi.fn();
  const loaded: { family: string; source: ArrayBuffer; load: () => Promise<unknown> }[] = [];
  class Face {
    family: string;
    source: ArrayBuffer;
    constructor(family: string, source: ArrayBuffer) {
      this.family = family;
      this.source = source;
      loaded.push(this);
    }
    load() {
      return Promise.resolve(this);
    }
  }
  vi.stubGlobal('FontFace', Face);
  Object.defineProperty(document, 'fonts', { configurable: true, value: { add, delete: remove } });
  const fetcher = vi.fn().mockImplementation(() => Promise.resolve(new Response(new Uint8Array([1, 2]))));
  vi.stubGlobal('fetch', fetcher);
  const { result, rerender, unmount } = renderHook(({ url }) => useFontPreview(url), {
    initialProps: { url: '/api/catalog/assets/one/media/source' },
  });
  await waitFor(() => expect(add).toHaveBeenCalledTimes(1));
  expect(result.current).toBe(loaded[0]?.family);
  expect(fetcher).toHaveBeenCalledWith(
    '/api/catalog/assets/one/media/source',
    expect.objectContaining({ credentials: 'include' }),
  );
  expect(add).toHaveBeenCalledWith(loaded[0]);
  rerender({ url: '/api/catalog/assets/two/media/source' });
  await waitFor(() => expect(add).toHaveBeenCalledTimes(2));
  expect(remove).toHaveBeenCalledWith(loaded[0]);
  unmount();
  expect(remove).toHaveBeenCalledWith(loaded[1]);
});

it('registers a variable face with its weight range and style', async () => {
  const construct = vi.fn();
  vi.stubGlobal(
    'FontFace',
    class {
      constructor(...args: unknown[]) {
        construct(...args);
      }
      load() {
        return Promise.resolve(this);
      }
    },
  );
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(new Uint8Array([1]))));
  Object.defineProperty(document, 'fonts', { configurable: true, value: { add: vi.fn(), delete: vi.fn() } });
  const { unmount } = renderHook(() => useFontPreview('/api/catalog/assets/one/media/source', '100 900', 'italic'));
  await waitFor(() =>
    expect(construct).toHaveBeenCalledWith(expect.any(String), expect.any(ArrayBuffer), {
      weight: '100 900',
      style: 'italic',
    }),
  );
  unmount();
});

it('does not install a font when its request completes after unmount', async () => {
  let finish!: (response: Response) => void;
  const add = vi.fn();
  Object.defineProperty(document, 'fonts', { configurable: true, value: { add, delete: vi.fn() } });
  const construct = vi.fn();
  vi.stubGlobal(
    'FontFace',
    class {
      constructor() {
        construct();
      }
      load() {
        return Promise.resolve(this);
      }
    },
  );
  vi.stubGlobal(
    'fetch',
    vi.fn(
      () =>
        new Promise<Response>((resolve) => {
          finish = resolve;
        }),
    ),
  );
  const { unmount } = renderHook(() => useFontPreview('/api/catalog/assets/one/media/source'));
  unmount();
  await act(async () => finish(new Response(new Uint8Array([1]))));
  expect(construct).not.toHaveBeenCalled();
  expect(add).not.toHaveBeenCalled();
});

it('does not install a font whose load finishes after unmount', async () => {
  let finish!: (face: unknown) => void;
  const add = vi.fn();
  const load = vi.fn(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  vi.stubGlobal(
    'FontFace',
    class {
      load = load;
    },
  );
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(new Uint8Array([1]))));
  Object.defineProperty(document, 'fonts', { configurable: true, value: { add, delete: vi.fn() } });
  const { unmount } = renderHook(() => useFontPreview('/api/catalog/assets/one/media/source'));
  await waitFor(() => expect(load).toHaveBeenCalledOnce());
  unmount();
  await act(async () => finish({}));
  expect(add).not.toHaveBeenCalled();
});

it('does not request a font from outside the catalogue media path', () => {
  const fetcher = vi.fn();
  vi.stubGlobal('fetch', fetcher);
  vi.stubGlobal('FontFace', class {});
  Object.defineProperty(document, 'fonts', { configurable: true, value: { add: vi.fn(), delete: vi.fn() } });
  const { result, rerender } = renderHook(({ url }) => useFontPreview(url), {
    initialProps: { url: 'https://example.invalid/font.ttf' },
  });
  expect(result.current).toBeNull();
  rerender({ url: '/api/catalog/../../outside.ttf' });
  expect(result.current).toBeNull();
  expect(fetcher).not.toHaveBeenCalled();
});

it('reports failed previews and clears the failure while a different face loads', async () => {
  let finish!: (response: Response) => void;
  vi.stubGlobal(
    'FontFace',
    class {
      load() {
        return Promise.resolve(this);
      }
    },
  );
  vi.stubGlobal(
    'fetch',
    vi
      .fn()
      .mockResolvedValueOnce(new Response('', { status: 503 }))
      .mockImplementationOnce(() => new Promise<Response>((resolve) => (finish = resolve))),
  );
  Object.defineProperty(document, 'fonts', { configurable: true, value: { add: vi.fn(), delete: vi.fn() } });
  const { result, rerender, unmount } = renderHook(({ url }) => useFontPreview(url), {
    initialProps: { url: '/api/catalog/assets/one/media/source' },
  });
  await waitFor(() => expect(result.current).toBeNull());
  rerender({ url: '/api/catalog/assets/two/media/source' });
  expect(result.current).toBeUndefined();
  await act(async () => finish(new Response(new Uint8Array([1]))));
  await waitFor(() => expect(result.current).toMatch(/^ogm-preview-/));
  unmount();
});
