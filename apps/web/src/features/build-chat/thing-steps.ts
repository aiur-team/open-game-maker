import type { ChangeEditor } from '../editor/chat-change/apply';

/** Which step of the editor each turn made for placed things: its Undo stays while that step is the last one (#5285). */
export function thingSteps(open: () => ChangeEditor['history']) {
  const made = new Map<string, { before: unknown; step?: unknown }>();
  return {
    /** Call it before the step; what it answers with, once the step is made. */
    before(turnId: string) {
      const before = open()?.steps().at(-1);
      return () => void made.set(turnId, { before });
    },
    undoOf(turnId: string): ChangeEditor['history'] {
      const mine = made.get(turnId);
      const history = open();
      if (!mine || !history) return undefined;
      const steps = history.steps();
      /* The editor takes a step in a moment later. Their number says nothing: it keeps only the last ones. */
      if (steps.at(-2) === mine.before) mine.step ??= steps.at(-1);
      return mine.step !== undefined && steps.at(-1) === mine.step ? history : undefined;
    },
  };
}
