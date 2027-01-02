import { useCallback, useLayoutEffect, useRef } from 'react';
import type { SaveData } from '@ogm/contracts/browser';

import type { MountGameFrameOptions } from '../../features/editor/frame';
import { assertRecoverableSave, type PlayerSaves } from './player-saves';

type Options = {
  scope: PlayerSaves | undefined;
  room: { current: string | undefined };
  canRestart: boolean;
  onRestart(): void;
  /** The chosen save is the stored one now, and the game runs from it. */
  onRestored?(save: SaveData<unknown>): void;
};

type PendingRestart = {
  scope: PlayerSaves;
  save: SaveData<unknown>;
  confirm(): Promise<void>;
  resolve(): void;
  reject(reason: unknown): void;
  timer: ReturnType<typeof setTimeout>;
  taken: boolean;
};

type RestartFrame = {
  options: Pick<MountGameFrameOptions, 'startupRestore' | 'onStartupRestoreSuccess' | 'onStartupRestoreError'>;
  dispose(): void;
};

function eligible({ scope, room, canRestart }: Options) {
  return canRestart && room.current === undefined ? scope : undefined;
}

/** Hydrate a fresh solo frame before an imported engine opens its native storage. */
export function useImportedSaveRestart(options: Options) {
  const latest = useRef(options);
  latest.current = options;
  const pending = useRef<PendingRestart | undefined>(undefined);
  const mounted = useRef(false);
  const abort = useCallback((error: unknown = new Error('save restart cancelled')) => {
    const request = pending.current;
    if (!request) return;
    pending.current = undefined;
    clearTimeout(request.timer);
    request.reject(error);
  }, []);

  useLayoutEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      abort();
    };
  }, [abort]);
  const scope = eligible(options);
  useLayoutEffect(() => {
    if (pending.current && pending.current.scope !== scope) abort();
  }, [abort, scope]);

  function restart(save: SaveData<unknown>, confirm: () => Promise<void>): Promise<void> {
    const current = latest.current;
    if (!mounted.current || !scope || eligible(current) !== scope || pending.current)
      return Promise.reject(new Error('save restart unavailable'));
    return new Promise<void>((resolve, reject) => {
      pending.current = {
        scope,
        save,
        confirm,
        resolve,
        reject,
        taken: false,
        timer: setTimeout(() => abort(new Error('save restart timed out')), 90_000),
      };
      try {
        current.onRestart();
      } catch (error) {
        abort(error);
      }
    });
  }

  function take(): RestartFrame | undefined {
    const request = pending.current;
    if (!request || request.taken) return undefined;
    if (eligible(latest.current) !== request.scope) {
      abort();
      return undefined;
    }
    request.taken = true;
    const requireCurrent = () => {
      if (pending.current !== request || eligible(latest.current) !== request.scope)
        throw new Error('save restart scope changed');
    };
    const cancel = (error?: unknown) => {
      if (pending.current === request) abort(error);
    };
    return {
      options: {
        async startupRestore(manifest) {
          requireCurrent();
          if (!manifest.saves) throw new Error('save incompatible');
          await assertRecoverableSave(request.save, manifest);
          requireCurrent();
          return request.save;
        },
        async onStartupRestoreSuccess() {
          requireCurrent();
          await request.confirm();
          requireCurrent();
          latest.current.onRestored?.(request.save);
          clearTimeout(request.timer);
          pending.current = undefined;
          request.resolve();
        },
        onStartupRestoreError: cancel,
      },
      dispose: cancel,
    };
  }

  return { restart, take, abort };
}
