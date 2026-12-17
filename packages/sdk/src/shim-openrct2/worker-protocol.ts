import type { ActionFrame, PlayerSettings } from '@ogm/contracts';
import type { OwnedDataFile } from '../owned-data/validation.js';
import { isWasmOutOfMemory } from '../shim-core/startup.js';
import type { OpenRCT2V1Port } from './adapter.js';

/** Connect a reviewed native port to its parent frame's worker transport. */
export function connectOpenRCT2Worker(
  endpoint: EventTarget & { postMessage(message: unknown): void },
  createPort: (canvas: OffscreenCanvas) => OpenRCT2V1Port,
): () => void {
  const controller = new AbortController();
  let engine: OpenRCT2V1Port | undefined;
  let stopped = false;
  let opened = false;
  const stop = () => {
    if (stopped) return;
    stopped = true;
    endpoint.removeEventListener('message', receive);
    controller.abort();
    engine?.dispose();
  };
  const fail = (error?: unknown) => {
    if (stopped) return;
    try {
      stop();
    } catch {
      /* Preserve the terminal failure. */
    }
    try {
      endpoint.postMessage({ type: 'error', ...(isWasmOutOfMemory(error) ? { code: 'runtime-out-of-memory' } : {}) });
    } catch {
      /* The parent may already have terminated the worker. */
    }
  };
  const receive: EventListener = (event) => {
    const value: unknown = (event as MessageEvent).data;
    if (stopped || !value || typeof value !== 'object') return;
    const message = value as {
      type?: unknown;
      canvas?: OffscreenCanvas;
      files?: readonly OwnedDataFile[];
      paused?: boolean;
      settings?: PlayerSettings;
      frame?: ActionFrame;
    };
    try {
      if (message.type === 'dispose') {
        try {
          stop();
        } finally {
          endpoint.postMessage({ type: 'disposed' });
        }
      } else if (message.type === 'start') {
        if (
          opened ||
          !message.canvas ||
          !Array.isArray(message.files) ||
          typeof message.paused !== 'boolean' ||
          !message.settings
        ) {
          throw new Error('Invalid worker start');
        }
        opened = true;
        engine = createPort(message.canvas);
        const operation = engine.start({
          files: message.files,
          paused: message.paused,
          settings: message.settings,
          signal: controller.signal,
          firstFrame: () => {
            if (!stopped) endpoint.postMessage({ type: 'first-frame' });
          },
          failed: fail,
        });
        void operation
          .then(() => {
            if (!stopped) endpoint.postMessage({ type: 'started' });
          })
          .catch(fail);
      } else if (message.type === 'pause' && engine && typeof message.paused === 'boolean') {
        engine.setPaused(message.paused);
      } else if (message.type === 'settings' && engine && message.settings) {
        engine.setVolume(message.settings);
      } else if (message.type === 'input' && engine && message.frame) {
        engine.dispatchInput(message.frame);
      }
    } catch (error) {
      fail(error);
    }
  };
  endpoint.addEventListener('message', receive);
  return stop;
}
