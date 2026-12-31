/** A reset or close the game has not answered yet. */
export type PendingOperation = {
  phase: 'reset' | 'close';
  session: number;
  sequence: number;
  timer?: ReturnType<typeof setTimeout>;
  timedOut?: boolean;
};

export function forget(operations: Map<string, PendingOperation>) {
  for (const { timer } of operations.values()) clearTimeout(timer);
  operations.clear();
}
