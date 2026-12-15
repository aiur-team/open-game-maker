import { z } from 'zod';
import { CommandRequestPayload, Ulid } from './chat.js';

const uuidId = (prefix: 'g' | 'j' | 'm') =>
  z.string().regex(new RegExp(`^${prefix}_[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$`, 'u'));

// A producer must verify the Command with its daemon; the ID's shape does not prove it is live.
// Deduplication must include source, daemon, repository, ticket and Command; game Tasks also include game_id.
const identity = {
  // GitHub repository identity is case-insensitive; producers emit the lowercase spelling.
  repo: z.string().regex(/^[a-z0-9](?:[a-z0-9-]{0,98}[a-z0-9])?\/(?!\.{1,2}$)[a-z0-9._-]{1,100}$/u),
  ticket: z.string().regex(/^[1-9]\d{0,18}$/u),
  command_id: z.string().regex(/^dec_[a-f0-9]{16}$/u),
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
  // With no local alias, the job answer route uses the canonical command_id above. Before using an alias, the
  // producer/router must verify it belongs to this Command in this job.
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
  .describe('The producer must verify the live Command and its repository, ticket, daemon and game binding.');
export type TaskIdentity = z.infer<typeof TaskIdentity>;

export const tasksSchemas = { 'tasks.identity.v1': TaskIdentity } satisfies Record<string, z.ZodType>;
