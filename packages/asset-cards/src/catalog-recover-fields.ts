import { z } from 'zod';
import { catalogKind } from './catalog-kind.js';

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
