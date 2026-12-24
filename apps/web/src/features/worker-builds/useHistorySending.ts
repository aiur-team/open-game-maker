import { useEffect, useState } from 'react';
import type { GameCommand } from '@ogm/contracts';
import type { SessionAnsweredCommand } from './useAnsweredReviews';

let held: { scope: string; command: GameCommand }[] = [];
let completed: { scope: string; answer: SessionAnsweredCommand }[] = [];
const listeners = new Set<() => void>();
const publish = () => listeners.forEach((listener) => listener());

export function clearHistorySending() {
  held = [];
  completed = [];
  publish();
}

export function decisionIdentity(command: GameCommand) {
  return [
    command.ticket ?? null,
    command.job_id ?? null,
    command.command_id,
    command.decision_id,
    command.version,
  ] as const;
}

export function sameDecisionLineage(left: GameCommand, right: GameCommand): boolean {
  return (
    left.decision_id === right.decision_id &&
    left.command_id === right.command_id &&
    (left.ticket ?? null) === (right.ticket ?? null) &&
    (left.job_id ?? null) === (right.job_id ?? null)
  );
}
export function sameDecision(left: GameCommand, right: GameCommand): boolean {
  return sameDecisionLineage(left, right) && left.version === right.version;
}

export function historySendScope(
  creatorId: string | undefined,
  sessionId: string | undefined,
  source: string,
  ticket?: string | null,
  jobId?: string | null,
): string {
  return JSON.stringify([creatorId, sessionId, source, ticket ?? null, ticket ? null : (jobId ?? null)]);
}

export function useHistorySending<T extends GameCommand>(scope: string) {
  const [, update] = useState(0);
  useEffect(() => {
    const listener = () => update((version) => version + 1);
    listeners.add(listener);
    listener();
    return () => {
      listeners.delete(listener);
    };
  }, []);
  const retain = (command: T) => {
    held = [...held.filter((item) => item.scope !== scope || !sameDecision(item.command, command)), { scope, command }];
    publish();
  };
  const release = (command: T) => {
    held = held.filter((item) => item.scope !== scope || !sameDecision(item.command, command));
    publish();
  };
  const complete = (answer: SessionAnsweredCommand) => {
    completed = [
      ...completed.filter((item) => item.scope !== scope || !sameDecision(item.answer.command, answer.command)),
      { scope, answer },
    ].slice(-256);
    publish();
  };
  return {
    sending: held.filter((item) => item.scope === scope).map((item) => item.command as T),
    answers: completed.filter((item) => item.scope === scope).map((item) => item.answer),
    retain,
    release,
    complete,
  };
}

export function withSending<T extends GameCommand>(commands: readonly T[], sending: readonly T[]): T[] {
  return [...sending, ...commands.filter((command) => !sending.some((item) => sameDecisionLineage(item, command)))];
}
