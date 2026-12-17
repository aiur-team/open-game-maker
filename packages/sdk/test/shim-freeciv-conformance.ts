import type { Viewport } from '@ogm/contracts';
import { JSDOM } from 'jsdom';

import type { ShimConformanceFixture, ShimObservation } from '../../gm-verify/src/shims/conformance.js';
import type { ShimHostV1 } from '../src/shim-core/contract.js';
import { freecivV1Adapter } from '../src/shim-freeciv/index.js';

type ClientModule = {
  wgStartServer(args: string[]): boolean;
  FS: { mkdirTree(path: string): void; writeFile(path: string, bytes: Uint8Array): void };
  callMain(args: string[]): number | void;
  onRuntimeInitialized(): void;
};
const viewport: Viewport = {
  w: 800,
  h: 600,
  dpr: 1,
  orientation: 'landscape',
  safe: { top: 0, right: 0, bottom: 0, left: 0 },
};

function observation() {
  const order: ShimObservation['order'][number][] = [];
  const observed: ShimObservation = {
    bridgeReady: true,
    startupHold: true,
    progress: 0,
    renderedFrames: 0,
    completions: 0,
    order,
    inputDowns: 0,
    inputUps: 0,
    nativeInputs: 0,
    held: false,
    hostPauses: 0,
    nativePauses: 0,
    gameTicks: 0,
    audioTicks: 0,
    gain: 0,
    registrations: 0,
  };
  return { order, observed };
}

function createWorker(observed: ShimObservation, leak: boolean): Worker {
  let terminated = false;
  observed.registrations++;
  return {
    onmessage: null,
    onerror: null,
    onmessageerror: null,
    postMessage() {},
    terminate() {
      if (!terminated && !leak) observed.registrations--;
      terminated = true;
    },
  } as unknown as Worker;
}

export function freecivV1Fixture(leak = false): ShimConformanceFixture {
  return {
    name: 'Freeciv V1 synthetic',
    open() {
      const frame = new JSDOM('<!doctype html><canvas></canvas>', { url: 'https://game.example.test/index.html' });
      const page = frame.window as typeof frame.window & { Module?: ClientModule };
      const canvas = page.document.querySelector('canvas')!;
      const { order, observed } = observation();
      let paused = false;
      let disposed = false;
      let firstFrame!: () => void;
      const host: ShimHostV1<never> = {
        capabilities: new Set(),
        viewport: {
          current: () => viewport,
          onChange: () => {
            observed.registrations++;
            return () => {
              observed.registrations--;
            };
          },
        },
        settings: { onChange: () => () => undefined },
        onInput: () => () => undefined,
        loadProgress: () => {
          observed.progress++;
        },
        ready: () => {
          observed.completions++;
          order.push('complete');
        },
      };
      const runtime = freecivV1Adapter.boot(
        {
          client: {
            canvas,
            clientScriptUrl: './freeciv-sdl2.js',
            files: { '/data/game.ruleset': new Uint8Array([1]) },
            createWorker: () => createWorker(observed, leak),
            maxFilesBytes: 16,
            maxSaveBytes: 8,
            onError: () => undefined,
            onSave: () => undefined,
            timeoutMs: 1000,
          },
          port: {
            observeFirstFrame(callback) {
              firstFrame = callback;
              observed.registrations++;
              return () => {
                observed.registrations--;
              };
            },
            setPaused(value) {
              paused = value;
            },
            dispose() {
              disposed = true;
              frame.window.close();
            },
          },
        },
        host,
      );
      const client = page.Module!;
      client.FS = { mkdirTree() {}, writeFile() {} };
      client.callMain = () => {
        if (!client.wgStartServer([])) throw new Error('Synthetic Freeciv worker did not start');
      };
      return {
        observe: () => ({ ...observed, order: [...order] }),
        releaseStartup() {
          observed.startupHold = false;
          client.onRuntimeInitialized();
        },
        async advance(opportunities) {
          if (disposed) return;
          await Promise.resolve();
          if (opportunities > 0 && !observed.renderedFrames) {
            observed.renderedFrames++;
            order.push('render');
            firstFrame();
            await runtime.startup;
          }
          if (!paused) observed.gameTicks += opportunities;
        },
        press() {},
        pause() {
          observed.hostPauses++;
          runtime.setPaused(true);
        },
        resume: () => runtime.setPaused(false),
        blur() {},
        setVolume() {},
        dispose: runtime.dispose,
        close: runtime.dispose,
      };
    },
  };
}

export const freecivV1Conformance = freecivV1Fixture();
