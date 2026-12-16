import { createResumeGate, pausableTimeout } from '../shim-core/pausable-timeout.js';
import type { LuantiLaunchOptions } from './runtime.js';

type PendingKind = 'fs' | 'pack' | 'check' | 'install' | 'frame' | 'zip' | 'exit-zip';
export type Pending = {
  kind: PendingKind;
  key?: string | number;
  resolve(value?: unknown): void;
  reject(error: Error): void;
  cancelWait(): void;
  chunks?: Uint8Array[];
  size?: number;
  failure?: Error;
  archiveDone?: boolean;
  archive?: Uint8Array;
};

export function createLuantiOperations(timeoutMs: number, failCapture: () => void) {
  let pending: Pending | undefined;
  function finish(kind: PendingKind, key: string | number | undefined, error?: Error, value?: unknown): void {
    if (!pending || pending.kind !== kind || pending.key !== key) return;
    const current = pending;
    pending = undefined;
    current.cancelWait();
    if (error) current.reject(error);
    else current.resolve(value);
  }
  function wait<T>(
    kind: PendingKind,
    key: string | number | undefined,
    invoke: () => void,
    options?: LuantiLaunchOptions,
  ): Promise<T> {
    if (pending) return Promise.reject(new Error('Another Luanti operation is in progress'));
    const signal = options?.signal;
    if (signal?.aborted) return Promise.reject(signal.reason);
    return new Promise<T>((resolve, reject) => {
      let cancelTimer = () => {};
      const resume = createResumeGate(options?.pause);
      const abort = () => {
        const reason = signal?.reason;
        if (kind === 'zip' || kind === 'exit-zip') failCapture();
        finish(kind, key, reason instanceof Error ? reason : new DOMException('Luanti launch aborted', 'AbortError'));
      };
      pending = {
        kind,
        key,
        resolve: (value) => resolve(value as T),
        reject,
        cancelWait() {
          cancelTimer();
          resume.dispose();
          signal?.removeEventListener('abort', abort);
        },
      };
      signal?.addEventListener('abort', abort, { once: true });
      cancelTimer = pausableTimeout(
        () => {
          if (kind === 'zip' || kind === 'exit-zip') failCapture();
          finish(kind, key, new Error(`Luanti ${kind} timed out`));
        },
        timeoutMs,
        options?.pause,
      );
      const start = () => {
        try {
          invoke();
        } catch (error) {
          finish(kind, key, error instanceof Error ? error : new Error(String(error)));
        }
      };
      if (kind !== 'frame' || !resume.defer(start)) start();
    });
  }
  return {
    get pending() {
      return pending;
    },
    finish,
    wait,
  };
}
