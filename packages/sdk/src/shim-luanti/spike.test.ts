// @vitest-environment node

import { readFileSync } from 'node:fs';
import { URL, fileURLToPath } from 'node:url';
import { runInNewContext } from 'node:vm';
import { JSDOM } from 'jsdom';
import { describe, expect, it, vi } from 'vitest';

const fixtureDir = new URL('../../../../ops/luanti-spike/', import.meta.url);
const html = readFileSync(fileURLToPath(new URL('index.html', fixtureDir)), 'utf8');
// The operator stages the SDK module separately. Inject its fixture-facing API.
const script = readFileSync(fileURLToPath(new URL('spike.mjs', fixtureDir)), 'utf8').replace(
  /^import .* from '\.\/sdk\/index\.js';\n/u,
  '',
);

describe('Luanti desktop spike', () => {
  it.each([
    ['baseline', 'a', 0],
    ['baseline', 'b', 1],
    ['solo', 'a', 0],
  ])('uses the staged %s build (%s), preserves Save input and reports exit %i', async (variant, hex, exitStatus) => {
    const other = variant === 'baseline' ? 'solo' : 'baseline';
    const digest = hex.repeat(64);
    const { window } = new JSDOM(html, { url: `http://127.0.0.1/${variant}/index.html?build=${other}` });
    try {
      const { document } = window;
      const nativeInput = vi.fn();
      const socketInit = vi.fn();
      const nativeExit = vi.fn();
      const createLuantiAdapter = vi.fn(() => ({
        callbacks: { emloop_exited: nativeExit },
        launch: vi.fn().mockResolvedValue(undefined),
      }));
      const context = {
        window,
        document,
        location: window.location,
        URLSearchParams,
        TextDecoder,
        AbortSignal,
        setTimeout,
        clearTimeout,
        performance,
        console: { info: vi.fn(), error: vi.fn() },
        detectLuantiFeatures: () => ({}),
        luantiManifestFields: {},
        createLuantiAdapter,
        loadLuantiRuntime: (_features: unknown, load: () => Promise<unknown>) => load(),
        fetch: async (url: string) =>
          url === './runtime/build.txt' ? new Response(`${variant}\n${digest}\n`) : new Response(new Uint8Array([1])),
        Module: { cwrap: () => socketInit },
        emloop_ready: () => {},
        emloop_exited: nativeExit,
      };
      vi.spyOn(document.head, 'append').mockImplementation(() => {
        window.addEventListener('mousedown', nativeInput, true);
        window.addEventListener('keydown', nativeInput, true);
        context.Module.cwrap = () => socketInit;
        context.emloop_ready();
      });
      runInNewContext(script, context);
      document.querySelector('form')!.dispatchEvent(new window.Event('submit', { cancelable: true }));
      await vi.waitFor(() => expect(document.querySelector('output')!.value).toMatch(/^First frame/));
      expect(createLuantiAdapter).toHaveBeenCalledWith(
        expect.objectContaining({ engineRevision: expect.stringMatching(`\\+${variant}\\+${digest}$`) }),
      );
      expect(socketInit).toHaveBeenCalledTimes(variant === 'baseline' ? 1 : 0);

      const save = document.querySelector<HTMLButtonElement>('#save')!;
      const canvas = document.querySelector('canvas')!;
      for (const eventName of ['mousedown', 'keydown']) {
        const event = new window.Event(eventName, { bubbles: true, cancelable: true });
        expect(save.dispatchEvent(event)).toBe(true);
        expect(nativeInput).not.toHaveBeenCalled();
        canvas.dispatchEvent(new window.Event(eventName, { bubbles: true }));
        expect(nativeInput).toHaveBeenCalledOnce();
        nativeInput.mockClear();
      }

      expect(save.disabled).toBe(false);
      context.emloop_exited(exitStatus);
      expect(nativeExit).toHaveBeenCalledExactlyOnceWith(exitStatus);
      expect(save.disabled).toBe(true);
      expect(document.querySelector('output')!.value).toContain(`Luanti exited (${exitStatus})`);
    } finally {
      window.close();
    }
  });
});
