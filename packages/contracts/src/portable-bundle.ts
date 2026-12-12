import { z } from 'zod';

import { pakSavesSchema, scoreboardDeclSchema } from './handheld.js';
import {
  capabilitySchema,
  miniWorkerFileSchema,
  portableBudgetsSchema,
  portablePadButtonSchema,
  portableRenderSchema,
  portableRomSchema,
  profileSchema,
  textEntryKindSchema,
} from './portable.js';

const bundle = z.strictObject({
  standard: z.literal(1),
  id: z.string().min(1).max(64),
  slug: z
    .string()
    .max(64)
    .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/u),
  title: z.string().min(1).max(80),
  buildId: z
    .string()
    .max(80)
    .regex(/^[A-Za-z0-9][A-Za-z0-9_-]*$/u),
  sdk: z.string().min(1).max(64),
  profile: profileSchema,
  requires: z.array(capabilitySchema),
  render: portableRenderSchema,
  pad: z.record(z.string().min(1).max(32), portablePadButtonSchema),
  budgets: z.partialRecord(profileSchema, portableBudgetsSchema),
  scoreboards: z.array(scoreboardDeclSchema).max(8),
  saves: pakSavesSchema,
  text: z.array(textEntryKindSchema),
  offlineModes: z.array(z.string().min(1)),
});

/** The resolved portable.json emitted by gm export, before firmware packaging adds installation identity. */
export const portableBundleSchema = z
  .discriminatedUnion('kind', [
    bundle.extend({
      kind: z.literal('ogm'),
      entry: z.literal('game/game.js'),
      worker: miniWorkerFileSchema.optional(),
    }),
    bundle.extend({
      kind: z.literal('rom'),
      entry: z.string().regex(/^game\/[A-Za-z0-9_-][A-Za-z0-9._-]*\.gba$/u),
      rom: portableRomSchema,
    }),
  ])
  .refine((value) => value.kind !== 'rom' || value.entry === `game/${value.rom.file}`, {
    path: ['entry'],
    message: 'The bundle entry must name the declared cart',
  })
  .refine((value) => value.kind !== 'ogm' || value.worker === undefined || value.profile === 'mini', {
    path: ['worker'],
    message: 'Only Mini bundles can contain a worker',
  })
  .meta({
    type: 'object',
    if: { required: ['worker'] },
    then: { properties: { profile: { const: 'mini' } } },
  });
export type PortableBundle = z.infer<typeof portableBundleSchema>;

export const bundleSchemas = { 'portable.bundle.v1': portableBundleSchema } as const;
