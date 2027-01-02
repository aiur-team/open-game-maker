import type { ChangeEditor, ChangeHistory } from '../editor/chat-change/apply';

/** Which step of the editor each turn made for placed things: its Undo stays while that step is the last one (#5285). */
export function thingSteps(open: () => ChangeEditor['history']) {
  const made = new Map<string, unknown>();
  const listeners = new Set<() => void>();
  const tell = () => listeners.forEach((listener) => listener());
  return {
    /** Call it before the change; call what it answers with once the change is made. */
    watch(turnId: string): () => void {
      const history = open();
      const before = history?.settled();
      return () =>
        void Promise.all([before, history?.settled()]).then(([was, is]) => {
          /* Nothing where no step came of it, or another one came with it: Undo would take back something else. */
          if (!was || !is || is.id === was.id || is.line.at(-2) !== was.line.at(-1)) return;
          made.set(turnId, is.id);
          tell();
        });
    },
    canUndo: (turnId: string): boolean => made.has(turnId) && open()?.mark().id === made.get(turnId),
    /** Whether it took the step back. A change that is still being saved comes first, and then it does not. */
    async undo(turnId: string): Promise<boolean> {
      const history = open();
      const mine = made.get(turnId);
      if (!history || !made.delete(turnId)) return false;
      tell();
      const last = await history.settled();
      if (last?.id !== mine) return false;
      history.undo();
      return true;
    },
    subscribe(history: ChangeHistory | undefined, listener: () => void): () => void {
      listeners.add(listener);
      const stop = history?.subscribe(listener);
      return () => {
        listeners.delete(listener);
        stop?.();
      };
    },
  };
}
