import { TaskItem, type QuestionSession, type TaskItem as Task } from '@ogm/contracts/browser';
import type { WorkerReview } from '../features/worker-builds/useWorkerReviews';

export const BLOBS = 'g_00000000-0000-4000-8000-000000000001';
export const CASTLE = 'g_00000000-0000-4000-8000-000000000002';
export const FOREIGN = 'g_00000000-0000-4000-8000-000000000003';
export const VERDICT_OPTIONS = [
  { id: 'approved', label: 'Approve' },
  { id: 'needs_work', label: 'Needs work' },
];

export function roundFixture(
  gameId: string,
  question: string,
  id = 'r',
  ticket = '3',
  media: object[] = [],
): WorkerReview {
  return { kind: 'round', gameId, round: { id, ticket, question, media } } as WorkerReview;
}

export function foreignReview(question: string) {
  return {
    game_id: FOREIGN,
    game_title: 'Other',
    ticket: '3',
    review_round_id: 'r',
    question,
    options: VERDICT_OPTIONS,
  };
}

type FixtureCommand = {
  game_id?: string;
  game_title?: string;
  decision_id: string;
  ticket?: string | null;
  title: string;
  question: string;
  options?: { id: string; label: string }[];
  blocking?: boolean;
  summary?: string;
  text_only?: boolean;
  review_round_id?: string;
  opened_at?: string;
};

export function canonicalTaskId(id: string): string {
  return `dec_${Array.from(id, (character) => character.charCodeAt(0).toString(16).padStart(2, '0'))
    .join('')
    .padEnd(16, '0')
    .slice(0, 16)}`;
}

export function taskFixture(command: FixtureCommand, session?: QuestionSession): Task {
  const id = canonicalTaskId(command.decision_id);
  const ticket = command.ticket ?? '12';
  return TaskItem.parse({
    identity: command.game_id
      ? { source: 'game', daemon: 'game', repo: 'fixture/games', game_id: command.game_id, ticket, command_id: id }
      : { source: 'core', daemon: 'core', repo: 'fixture/core', ticket, command_id: id },
    command: {
      ...command,
      job_id: null,
      command_id: id,
      decision_id: id,
      ticket,
      version: 1,
      blocking: command.blocking ?? false,
      text_only: command.text_only ?? !command.review_round_id,
      opened_at: command.opened_at ?? '2026-12-16T00:00:00.000Z',
      options: command.options?.length
        ? command.options
        : [
            { id: 'a', label: 'A' },
            { id: 'b', label: 'B' },
          ],
    },
    ...(command.game_id ? { game_title: command.game_title ?? command.game_id } : {}),
    ...(session ? { question_session: session } : {}),
  });
}
