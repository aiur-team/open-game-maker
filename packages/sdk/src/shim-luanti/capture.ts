import type { createLuantiOperations } from './operations.js';
import type { LuantiCaptureOptions, LuantiSave, WithQuiescentWorld } from './runtime.js';

function abortable<T>(operation: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return operation;
  if (signal.aborted) {
    void operation.catch(() => undefined);
    return Promise.reject(signal.reason);
  }
  return new Promise<T>((resolve, reject) => {
    const abort = () => reject(signal.reason);
    signal.addEventListener('abort', abort, { once: true });
    operation.then(
      (value) => {
        signal.removeEventListener('abort', abort);
        resolve(value);
      },
      (error: unknown) => {
        signal.removeEventListener('abort', abort);
        reject(error);
      },
    );
  });
}

export function createLuantiCapture(deps: {
  available(): boolean;
  running(): boolean;
  failed(): boolean;
  markFailed(): void;
  setCapturing(value: boolean): void;
  nextId(): number;
  zip(id: number): void;
  saveResult(bytes: Uint8Array): LuantiSave;
  operations: ReturnType<typeof createLuantiOperations>;
}) {
  return async (withQuiescentWorld: WithQuiescentWorld, options?: LuantiCaptureOptions): Promise<LuantiSave> => {
    if (!deps.available()) throw new Error('Luanti is not available for a snapshot');
    if (options?.signal?.aborted) throw options.signal.reason;
    deps.setCapturing(true);
    let invoked = false;
    let active = true;
    let unsafeNotified = false;
    let quiescenceSettled = true;
    let captured: Uint8Array | undefined;
    const unsafe = (error: unknown) => {
      if (unsafeNotified) return;
      unsafeNotified = true;
      try {
        options?.onUnsafe?.(error);
      } catch {
        // Preserve the capture failure if cleanup also fails.
      }
    };
    try {
      const quiescence = Promise.resolve(
        withQuiescentWorld(() => {
          if (!active || invoked || !deps.running())
            return Promise.reject(new Error('Invalid Luanti snapshot request'));
          invoked = true;
          const id = deps.nextId();
          const operation = deps.operations
            .wait<Uint8Array>('zip', id, () => deps.zip(id), options)
            .then(
              (result) => {
                captured = result;
                return result;
              },
              (error: unknown) => {
                if (deps.failed()) unsafe(error);
                throw error;
              },
            );
          // A broken wrapper may abandon the callback promise before the native job settles.
          void operation.catch(() => {});
          return operation;
        }),
      );
      quiescenceSettled = false;
      const release = () => {
        quiescenceSettled = true;
        if (!active) deps.setCapturing(false);
      };
      void quiescence.then(release, release);
      await abortable(quiescence, options?.signal);
      if (!invoked || !captured) throw new Error('Luanti snapshot was not captured');
      return deps.saveResult(captured);
    } catch (error) {
      const pending = deps.operations.pending;
      if (pending?.kind === 'zip') {
        deps.markFailed();
        unsafe(error);
        deps.operations.finish('zip', pending.key, new Error('Luanti snapshot was abandoned'));
      }
      throw error;
    } finally {
      active = false;
      if (quiescenceSettled) deps.setCapturing(false);
    }
  };
}
