import { expect, it, vi } from 'vitest';

import { loadPrebuiltFactory, readBoundedPayload } from './prebuilt-loader.js';

it('refuses an existing factory global without loading the script', async () => {
  const original = () => undefined;
  const load = vi.fn();
  Reflect.set(globalThis, 'PrebuiltLoaderTest', original);
  try {
    await expect(
      loadPrebuiltFactory('/factory.js', 'PrebuiltLoaderTest', new AbortController().signal, load),
    ).rejects.toThrow('already exists');
    expect(load).not.toHaveBeenCalled();
    expect(Reflect.get(globalThis, 'PrebuiltLoaderTest')).toBe(original);
  } finally {
    Reflect.deleteProperty(globalThis, 'PrebuiltLoaderTest');
  }
});

it('restores the previous global descriptor after a failed or disposed load', async () => {
  const name = 'PrebuiltLoaderTest';
  const previous = { configurable: true, enumerable: false, writable: true, value: undefined };
  Object.defineProperty(globalThis, name, previous);
  try {
    await expect(
      loadPrebuiltFactory('/factory.js', name, new AbortController().signal, async () => {
        Reflect.set(globalThis, name, 'not a factory');
      }),
    ).rejects.toThrow('Missing prebuilt factory');
    expect(Object.getOwnPropertyDescriptor(globalThis, name)).toEqual(previous);
    const loaded = await loadPrebuiltFactory('/factory.js', name, new AbortController().signal, async () => {
      Reflect.set(globalThis, name, () => Promise.resolve({}));
    });
    loaded.dispose();
    expect(Object.getOwnPropertyDescriptor(globalThis, name)).toEqual(previous);
  } finally {
    Reflect.deleteProperty(globalThis, name);
  }
});

it('rejects a streamed payload as soon as it exceeds the remaining budget', async () => {
  const cancel = vi.fn();
  let pulls = 0;
  const body = new ReadableStream<Uint8Array>({
    pull(controller) {
      pulls += 1;
      controller.enqueue(Uint8Array.of(pulls, pulls));
    },
    cancel,
  });
  const signal = new AbortController().signal;
  await expect(readBoundedPayload(new Response(body), 4, signal)).rejects.toThrow('byte limit');
  expect(cancel).toHaveBeenCalledOnce();
  expect(pulls).toBeLessThanOrEqual(4);
});

it('combines admitted chunks and cancels when the session aborts', async () => {
  const abort = new AbortController();
  const cancel = vi.fn();
  const response = new Response(
    new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(Uint8Array.of(1, 2));
        controller.enqueue(Uint8Array.of(3));
        controller.close();
      },
    }),
  );
  expect([...(await readBoundedPayload(response, 4, abort.signal))]).toEqual([1, 2, 3]);
  const pending = new Response(new ReadableStream<Uint8Array>({ cancel }));
  const result = readBoundedPayload(pending, 4, abort.signal);
  abort.abort();
  await expect(result).rejects.toMatchObject({ name: 'AbortError' });
  expect(cancel).toHaveBeenCalledOnce();
});
