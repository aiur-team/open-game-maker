import type { SceneDoc } from '@ogm/contracts/browser';

type SceneWork = {
  kind: 'scene';
  doc: SceneDoc;
  /** The place of the running game it is for. */
  here?: string;
  version: number;
  promise: Promise<void>;
  resolve(): void;
  reject(error: unknown): void;
};
type Work = SceneWork | { kind: 'operation'; execute(): Promise<void> };

/** Order scene snapshots and control operations while coalescing unsent snapshots of the same scene. */
export function createLiveSceneQueue(send: (doc: SceneDoc, here?: string) => Promise<void>) {
  const pending: Work[] = [];
  const failures = new Map<string, number>();
  let running: Promise<void> | undefined;
  let nextSendAt = 0;
  let version = 0;
  const key = ({ doc, here }: Pick<SceneWork, 'doc' | 'here'>) => `${doc.game}/${doc.scene}/${here ?? ''}`;
  async function drain() {
    try {
      while (pending.length) {
        if (pending[0]!.kind === 'scene') {
          const delay = nextSendAt - Date.now();
          if (delay > 0) await new Promise<void>((resolve) => setTimeout(resolve, delay));
        }
        const item = pending.shift()!;
        if (item.kind === 'operation') {
          await item.execute();
          continue;
        }
        nextSendAt = Date.now() + 200;
        try {
          await send(item.doc, item.here);
          if ((failures.get(key(item)) ?? 0) <= item.version) failures.delete(key(item));
          item.resolve();
        } catch (error) {
          failures.set(key(item), Math.max(failures.get(key(item)) ?? 0, item.version));
          item.reject(error);
        }
      }
    } finally {
      running = undefined;
      if (pending.length) running = drain();
    }
  }
  function apply(doc: SceneDoc, here?: string): Promise<void> {
    const nextVersion = ++version;
    const latest = pending.at(-1);
    if (latest?.kind === 'scene' && key(latest) === key({ doc, here })) {
      latest.doc = structuredClone(doc);
      latest.version = nextVersion;
      return latest.promise;
    }
    if (pending.length >= 8) {
      const error = new Error('Too many scene updates are waiting');
      failures.set(key({ doc, here }), nextVersion);
      return Promise.reject(error);
    }
    let resolve!: () => void;
    let reject!: (error: unknown) => void;
    const promise = new Promise<void>((yes, no) => {
      resolve = yes;
      reject = no;
    });
    pending.push({ kind: 'scene', doc: structuredClone(doc), here, version: nextVersion, promise, resolve, reject });
    running ??= drain();
    return promise;
  }
  function run<T>(operation: () => Promise<T>): Promise<T> {
    if (pending.length >= 32) return Promise.reject(new Error('Too many live operations are waiting'));
    const result = new Promise<T>((resolve, reject) => {
      pending.push({
        kind: 'operation',
        execute: async () => {
          try {
            resolve(await operation());
          } catch (error) {
            reject(error);
          }
        },
      });
    });
    running ??= drain();
    return result;
  }
  function assertConfirmed(): void {
    if (failures.size) throw new Error('A live scene update was not confirmed');
  }
  async function flush(): Promise<void> {
    while (running) await running;
    assertConfirmed();
  }
  return { apply, run, assertConfirmed, flush };
}
