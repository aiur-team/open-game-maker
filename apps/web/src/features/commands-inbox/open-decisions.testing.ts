import type { CreatorCommand, CreatorCommandsPage, TasksPage } from '@ogm/contracts/browser';

export const GARDEN = 'g_00000000-0000-4000-8000-000000000001';
export const HARBOUR = 'g_00000000-0000-4000-8000-000000000002';
const JOB = 'j_00000000-0000-4000-8000-000000000009';
const TITLES: Record<string, string> = { [GARDEN]: 'Garden', [HARBOUR]: 'Harbour' };

/** What `GET /me/commands` answers; `unavailable` says that some game could not be read, not which. */
export type OpenPage = CreatorCommandsPage & { unavailable?: boolean };

export function openDecision(n: number, title: string, change: Partial<CreatorCommand> = {}): CreatorCommand {
  const id = `dec_${String(n).padStart(16, '0')}`;
  const game_id = change.game_id ?? GARDEN;
  return {
    game_id,
    game_title: TITLES[game_id]!,
    job_id: null,
    ticket: '7',
    title,
    command_id: id,
    decision_id: id,
    version: 1,
    question: `${title}?`,
    blocking: false,
    opened_at: `2026-12-20T10:0${n}:00.000Z`,
    review_number: n,
    options: [
      { id: 'a', label: 'First' },
      { id: 'b', label: 'Second' },
    ],
    ...change,
  };
}

/** `GET /me/tasks` for the same decisions: each once, and none without a ticket, as `services/api/src/tasks/list.ts` does. */
export function tasksOf(page: OpenPage): TasksPage {
  const tasks = new Map<string, TasksPage['tasks'][number]>();
  for (const command of page.commands) {
    const { game_id, game_title, ticket, decision_id: command_id } = command;
    const key = JSON.stringify([game_id, ticket, command_id]);
    if (!ticket || command_id.startsWith('report:') || tasks.has(key)) continue;
    const identity = { source: 'game' as const, daemon: 'nuc', repo: 'studio/games', ticket, command_id, game_id };
    tasks.set(key, { identity, command, game_title });
  }
  return { tasks: [...tasks.values()], incomplete: page.unavailable === true };
}

const gate = openDecision(1, 'Gate');
const sky = openDecision(2, 'Sky');
const pier = openDecision(3, 'Pier', { game_id: HARBOUR });

/** The cases of #4809, made up. The API sorts blocking first, then the longest waiting. */
export const CASES = {
  'two games with one ticket number': { commands: [gate, pier] },
  'several questions on one ticket': { commands: [gate, sky] },
  'a repeated row': { commands: [gate, gate, sky] },
  'a partial page': { commands: [gate], unavailable: true },
  'two versions at once': { commands: [gate, { ...gate, version: 2, title: 'Gate, changed' }] },
  'one game refused': { commands: [gate, sky] },
  'a reopened ticket': { commands: [gate, openDecision(4, 'Gate after reopening')] },
  'a decision without a job, and one with': { commands: [gate, { ...sky, job_id: JOB, command_id: 'local-alias' }] },
  'a decision without a ticket': { commands: [{ ...gate, ticket: null }, sky] },
  'a blocking decision before an older one': { commands: [{ ...sky, blocking: true }, gate] },
} satisfies Record<string, OpenPage>;
export type Case = keyof typeof CASES;
