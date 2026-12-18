import type { JobStage, JobState, NotificationTrigger } from '@ogm/contracts';

import type { TurnaroundStageEvent } from '../qa/edit-turnaround.js';

export type AppEventMap = {
  notify: NotificationTrigger;
  'job.changed': { jobId: string; gameId: string; state: JobState };
  'job.started': { jobId: string; gameId: string; userIds: string[] };
  'budget.changed': { userId: string };
  'job.stage.changed': { jobId: string; from: JobStage | null; to: JobStage; text: string };
  'job.usage.changed': { jobId: string };
  // One edit-turnaround stage that no other table records (#3311); the QA context persists it.
  'turnaround.stage': TurnaroundStageEvent;
};

type Listener<K extends keyof AppEventMap> = (event: AppEventMap[K]) => void;

export interface AppEvents {
  on<K extends keyof AppEventMap>(kind: K, listener: Listener<K>): () => void;
  emit<K extends keyof AppEventMap>(kind: K, event: AppEventMap[K]): void;
}

// Synchronous, in-process. A throwing listener is logged and never stops the others or the emitter.
export function createAppEvents(log: (line: Record<string, unknown>) => void = () => {}): AppEvents {
  const listeners = new Map<keyof AppEventMap, Set<Listener<never>>>();

  return {
    on(kind, listener) {
      const set = listeners.get(kind) ?? new Set();
      listeners.set(kind, set);
      set.add(listener as Listener<never>);
      return () => {
        set.delete(listener as Listener<never>);
      };
    },
    emit(kind, event) {
      for (const listener of [...(listeners.get(kind) ?? [])]) {
        try {
          (listener as Listener<typeof kind>)(event);
        } catch (error) {
          log({ event: 'listener-error', kind, stack: (error as Error).stack ?? String(error) });
        }
      }
    },
  };
}
