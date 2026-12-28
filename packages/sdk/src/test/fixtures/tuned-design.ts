import { z } from 'zod';

const tuning = z.object({
  startFloor: z.number().int().min(1).max(6).default(1),
  godMode: z.boolean().default(false),
  difficulty: z.enum(['normal', 'ragnarok']).default('normal'),
});
export type Tuning = z.infer<typeof tuning>;

/** The design of a game that keeps its settings together, away from the ids of their controls. */
export const designSchema = z.object({
  schemaVersion: z.literal(1).default(1),
  globals: z.object({ tuning: tuning.prefault({}) }).prefault({}),
  entities: z.record(z.string(), z.unknown()).default({}),
});
