import { copyFile, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { build } from 'esbuild';
import type { Browser, BrowserContextOptions } from 'playwright';
import { afterAll, beforeAll, expect, test } from 'vitest';

import { sample, type Flavor, type Save } from '../fixtures/shims/game.js';
import { rejectInvalidInput } from '../fixtures/shims/stage.js';
import { hostFrameUrl, launch, openGame } from '../src/browser.js';
import { exposeStandardPad } from '../src/qa/standard-pad.js';
import { serveStatic } from '../src/server.js';
import {
  registerShimConformance,
  type ShimConformanceFixture,
  type ShimObservation,
} from '../src/shims/conformance.js';

type HostObservation = Pick<ShimObservation, 'bridgeReady' | 'startupHold' | 'progress' | 'completions' | 'hostPauses'>;
type HostFixture = {
  observe(): HostObservation;
  releaseStartup(): void;
  resume(): void;
  setVolume(volume: number, mute: boolean): void;
  restore(save: Save): Promise<Save>;
  capture(): Promise<Save>;
  poll(): void;
};
type GameFixture = {
  observe(): Omit<ShimObservation, keyof HostObservation>;
  advance(opportunities: number): Promise<void>;
  readAtStart(): readonly number[];
  dispose(): Promise<void>;
};
declare global {
  interface Window {
    __ogmConformanceHost: HostFixture;
    __ogmConformanceGame: GameFixture;
  }
}

const fixtureRoot = fileURLToPath(new URL('../fixtures/shims/', import.meta.url));
const shellRoot = fileURLToPath(new URL('../dist/shell/', import.meta.url));
let browser: Browser | undefined;
let gameServer: Awaited<ReturnType<typeof serveStatic>> | undefined;
let hostServer: Awaited<ReturnType<typeof serveStatic>> | undefined;
let work: string | undefined;

beforeAll(async () => {
  work = await mkdtemp(join(tmpdir(), 'ogm-shim-browser-'));
  await build({
    entryPoints: [join(fixtureRoot, 'browser-game.ts')],
    bundle: true,
    format: 'esm',
    outfile: join(work, 'fixture.js'),
  });
  await copyFile(join(fixtureRoot, 'index.html'), join(work, 'index.html'));
  hostServer = await serveStatic(shellRoot);
  gameServer = await serveStatic(work, { game: true });
  browser = await launch(process.env.GM_VERIFY_SOFTWARE_GL === '1');
});

afterAll(async () => {
  await Promise.all([browser?.close(), gameServer?.close(), hostServer?.close()]);
  if (work) await rm(work, { recursive: true, force: true });
});

function browserFixture(flavor: Flavor): ShimConformanceFixture {
  async function open(storageState?: BrowserContextOptions['storageState']) {
    const gameUrl = new URL(gameServer!.url);
    gameUrl.searchParams.set('fixture', flavor);
    const shell = new URL(hostFrameUrl(hostServer!.url, gameUrl.href, 'mobile', 'Shim conformance'));
    shell.searchParams.set('shimConformance', '1');
    return openGame(browser!, gameUrl.href, {
      viewport: 'phone',
      tier: 'mobile',
      app: { url: shell.href },
      ...(storageState ? { contextOptions: { storageState } } : {}),
    });
  }

  return {
    name: `${flavor} parent/frame`,
    saved: sample,
    stages: true,
    async open() {
      const session = await open();
      const { page, game } = session;
      try {
        await page.waitForFunction(() => {
          const host = window.__ogmConformanceHost?.observe();
          return host?.bridgeReady && host.progress > 0;
        });
      } catch (error) {
        await session.close();
        throw error;
      }
      let held = false;
      let disposed = false;
      const flush = () => page.evaluate(() => window.__ogmConformanceHost.capture());
      const advance = async (opportunities: number) => {
        await game.evaluate((count) => window.__ogmConformanceGame.advance(count), opportunities);
        if (!disposed) await flush();
      };
      const pad = async (buttons: readonly number[]) => {
        // Both browser realms have the same connected pad, but only the host polls it.
        await game.evaluate(exposeStandardPad, { buttons, axes: [] });
        await page.evaluate(exposeStandardPad, { buttons, axes: [] });
        await page.evaluate(() => window.__ogmConformanceHost.poll());
        await flush();
      };

      return {
        async observe() {
          return {
            ...(await page.evaluate(() => window.__ogmConformanceHost.observe())),
            ...(await game.evaluate(() => window.__ogmConformanceGame.observe())),
          };
        },
        async releaseStartup() {
          await page.evaluate(() => window.__ogmConformanceHost.releaseStartup());
          await flush();
        },
        advance,
        async press(active) {
          held = active;
          await pad(held ? [0] : []);
        },
        async pause(source) {
          if (source === 'escape') {
            await page.keyboard.press('Escape');
          } else {
            await pad(held ? [0, 9] : [9]);
            await advance(1);
          }
          await page.waitForFunction(() => {
            const state = window.__ogmConformanceHost.observe();
            return state.hostPauses > Number(document.body.dataset['observedPauses'] ?? 0);
          });
          await page.evaluate(() => {
            document.body.dataset['observedPauses'] = String(window.__ogmConformanceHost.observe().hostPauses);
          });
          if (source === 'start') await pad(held ? [0] : []);
          await flush();
        },
        async blur() {
          // Blur the host with a held device snapshot. GamepadPoller emits the neutral cancel frame.
          await page.evaluate(() => window.dispatchEvent(new Event('blur')));
          await flush();
        },
        async resume() {
          await page.evaluate(() => window.__ogmConformanceHost.resume());
          await flush();
        },
        async setVolume(volume, mute) {
          await page.evaluate(([value, muted]) => window.__ogmConformanceHost.setVolume(value, muted), [
            volume,
            mute,
          ] as const);
          await flush();
        },
        async dispose() {
          disposed = true;
          await game.evaluate(() => window.__ogmConformanceGame.dispose());
        },
        close: session.close,
        save: {
          async restore(saved) {
            const payload = { saveSchemaVersion: saved.format, data: saved.bytes };
            try {
              await page.evaluate((save) => window.__ogmConformanceHost.restore(save), payload);
              return true;
            } catch (error) {
              if (!(error instanceof Error) || !error.message.includes('Save restore was not confirmed')) throw error;
              return false;
            }
          },
          async capture() {
            const captured = await flush();
            return { format: captured.saveSchemaVersion, bytes: captured.data, slot: sample.slot };
          },
          async reopen(saved) {
            // The host owns the slot under the same game/player. The fresh opaque frame owns no origin storage.
            const key = ['local', 'player-0', saved.slot].join(':');
            await page.evaluate(
              ({ key, saved }) =>
                localStorage.setItem(
                  key,
                  JSON.stringify({
                    saveSchemaVersion: saved.format,
                    data: saved.bytes,
                  }),
                ),
              { key, saved },
            );
            const fresh = await open(await page.context().storageState());
            try {
              const restored = await fresh.page.evaluate(async (slot) => {
                const data = localStorage.getItem(slot);
                if (!data) throw new Error('Missing host-owned saved slot');
                const host = window.__ogmConformanceHost;
                await host.restore(JSON.parse(data) as Save);
                host.releaseStartup();
                await host.capture();
                return JSON.parse(data) as Save;
              }, key);
              await fresh.game.evaluate(() => window.__ogmConformanceGame.advance(1));
              const bytes = await fresh.game.evaluate(() => window.__ogmConformanceGame.readAtStart());
              expect(bytes).toEqual(restored.data);
              const captured = await fresh.page.evaluate(() => window.__ogmConformanceHost.capture());
              return { format: captured.saveSchemaVersion, bytes: captured.data, slot: saved.slot };
            } finally {
              await fresh.close();
            }
          },
        },
        stage: { rejectInvalidInput: () => rejectInvalidInput(flavor) },
      };
    },
  };
}

registerShimConformance(test, browserFixture('mgba'));
registerShimConformance(test, browserFixture('independent'));
