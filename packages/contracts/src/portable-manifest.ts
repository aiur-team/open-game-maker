import { z } from 'zod';

import { portablePadButtonSchema, textEntryKindSchema } from './portable-input.js';
import {
  capabilitySchema,
  portableBudgetsSchema,
  portableRenderApiSchema,
  profileSchema,
  screenSizeSchema,
  type Profile,
} from './portable-profiles.js';

const capabilitiesSchema = z.array(capabilitySchema);
export const portableRenderSchema = z.strictObject({
  api: portableRenderApiSchema,
  logical: screenSizeSchema.optional(),
  fit: z.enum(['responsive', 'fixed', 'integer']),
});
const optionalRender = portableRenderSchema.optional();
const perProfileRender = {
  web: optionalRender,
  mini: optionalRender,
  'handheld-linux': optionalRender,
  'handheld-android': optionalRender,
  deck: optionalRender,
} satisfies Record<Profile, typeof optionalRender>;

const portableTargets = {
  standard: z.literal(1),
  targets: z.array(profileSchema).min(1),
};

const portableGameManifestSchema = z.strictObject({
  ...portableTargets,
  kind: z.literal('ogm').optional(),
  requires: capabilitiesSchema,
  entries: z
    .partialRecord(profileSchema, z.strictObject({ entry: z.string().min(1), requires: capabilitiesSchema }))
    .optional(),
  render: z.strictObject({ default: portableRenderSchema, ...perProfileRender }),
  sim: z.array(z.string().min(1)).optional(),
  pad: z.record(z.string().min(1).max(32), portablePadButtonSchema).optional(),
  budgets: z.partialRecord(profileSchema, portableBudgetsSchema).optional(),
  text: z.array(textEntryKindSchema).optional(),
  offlineModes: z.array(z.string().min(1)).optional(),
});

/** Source path to a cart under the game root. */
export const portableRomSchema = z.strictObject({
  system: z.literal('gba'),
  file: z.string().regex(/^(?!(?:[^/]+\/)*\.{1,2}\/)(?:[A-Za-z0-9._ -]+\/)*[A-Za-z0-9._ -]+\.gba$/u),
  sram: z.literal('srm'),
});

const portableRomManifestSchema = z.strictObject({
  ...portableTargets,
  kind: z.literal('rom'),
  rom: portableRomSchema,
});

/** Portable game standard §3.2 and the ROM descriptor in §6. */
export const portableManifestSchema = z.discriminatedUnion('kind', [
  portableGameManifestSchema,
  portableRomManifestSchema,
]);
export type PortableManifest = z.infer<typeof portableManifestSchema>;
