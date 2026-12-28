import { z } from 'zod';
import { catalogKind } from './catalog-kind.js';
import { catalogAudio } from './catalog-sound.js';

const provenanceField = z.object({ by: z.string().optional(), locked: z.boolean().optional() });
export const recoveredProvenance = z
  .object({
    '*': provenanceField.extend({ tool: z.string().max(120).optional() }).optional(),
    subkind: provenanceField.optional(),
    sprite: provenanceField.optional(),
    'sprite.drawn_view': provenanceField.optional(),
  })
  .optional()
  .catch(undefined);

export function isRecoveryTool(raw: unknown): boolean {
  return (
    !!raw &&
    typeof raw === 'object' &&
    'kind' in raw &&
    typeof raw.kind === 'string' &&
    catalogKind(raw.kind) === 'tool'
  );
}

/** An older card's measurements. One that is malformed is left out, and the others stay. */
export const recoveredAudio = z
  .object({
    duration_s: z.number().nonnegative(),
    loudness_lufs: z.number().nullable().optional().catch(undefined),
    peak_dbfs: z.number().optional().catch(undefined),
    loopable: z.boolean().nullable().optional().catch(undefined),
    loop_points: z.object({ start_s: z.number(), end_s: z.number() }).optional().catch(undefined),
  })
  .transform(catalogAudio);
