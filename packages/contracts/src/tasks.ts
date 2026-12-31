import { z } from 'zod';
import { CommandRequestPayload, Ulid } from './chat.js';
import { GameCommand, QuestionSession } from './commands.js';

const uuidId = (prefix: 'g' | 'j' | 'm') =>
  z.string().regex(new RegExp(`^${prefix}_[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$`, 'u'));

const identity = {
  // GitHub repository identity is case-insensitive; producers emit the lowercase spelling.
  repo: z.string().regex(/^[a-z0-9](?:[a-z0-9-]{0,98}[a-z0-9])?\/(?!\.{1,2}$)[a-z0-9._-]{1,100}$/u),
  ticket: z.string().regex(/^[1-9]\d{0,18}$/u),
  // An Aiur decision id, or the id the app gives a question it keeps itself where Aiur is off (#4919).
  command_id: z.union([
    z.string().regex(/^dec_[a-f0-9]{16}$/u),
    z.string().regex(/^app_cp_[0-7][0-9A-HJKMNP-TV-Z]{25}$/u),
  ]),
};

export const GameTaskIdentity = z.strictObject({
  ...identity,
  source: z.literal('game'),
  daemon: z
    .string()
    .max(200)
    .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/u),
  // Forked games have stable ULID-based IDs; registered games use UUID-based IDs.
  game_id: z.union([uuidId('g'), z.string().regex(/^g_[0-7][0-9A-HJKMNP-TV-Z]{25}$/u)]),
  action: z
    .strictObject({
      job_id: uuidId('j'),
      local_alias: z
        .union([CommandRequestPayload.shape.command_id, Ulid, uuidId('m'), z.string().regex(/^m_[0-9a-f]{32}$/u)])
        .optional()
        .describe('Verify that the alias belongs to this Command and job before using it.'),
    })
    .describe('When local_alias is absent, route the action with the canonical command_id.')
    .optional(),
});

export const CoreTaskIdentity = z.strictObject({
  ...identity,
  source: z.literal('core'),
  daemon: z.enum(['core', 'pc']),
});

export const TaskIdentity = z
  .discriminatedUnion('source', [GameTaskIdentity, CoreTaskIdentity])
  .describe(
    'Verify the live Command and its repository, ticket, daemon and game binding. Deduplicate by source, daemon, repo, ticket and command_id, including game_id for game Tasks. Action is routing metadata, not identity.',
  );
export type TaskIdentity = z.infer<typeof TaskIdentity>;

export const TaskItem = z
  .object({
    identity: TaskIdentity,
    command: GameCommand,
    game_title: z.string().trim().min(1).max(200).optional(),
    question_session: QuestionSession.optional(),
  })
  .superRefine((item, ctx) => {
    if (item.identity.ticket !== item.command.ticket || item.identity.command_id !== item.command.decision_id)
      ctx.addIssue({ code: 'custom', message: 'Command must match Task identity' });
    if (item.identity.source === 'game' && !item.game_title)
      ctx.addIssue({ code: 'custom', message: 'Game Task requires its title' });
    if (
      item.question_session &&
      (item.identity.source !== 'game' || item.question_session.game_id !== item.identity.game_id)
    )
      ctx.addIssue({ code: 'custom', message: 'Question session must belong to the Task game' });
  });

export const TasksPage = z.object({ tasks: z.array(TaskItem), incomplete: z.boolean() });
export type TaskItem = z.infer<typeof TaskItem>;
export type TasksPage = z.infer<typeof TasksPage>;

export const tasksSchemas = { 'tasks.identity.v1': TaskIdentity } satisfies Record<string, z.ZodType>;
