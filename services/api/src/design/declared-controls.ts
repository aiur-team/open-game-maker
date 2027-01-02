import { controlDeclSchema, withHostControls, type GameManifest } from '@ogm/contracts';
import { z } from 'zod';

import { HttpError } from '../app/errors.js';

/** Every setting a maker can change in a game: those its build declares, and the host's own. */
export function declaredControls(manifest: GameManifest, error: 'build_manifest_invalid' | 'invalid_transaction') {
  const parsed = z.array(controlDeclSchema).safeParse((manifest as Record<string, unknown>).controls ?? []);
  if (parsed.success) return withHostControls(parsed.data);
  throw new HttpError(422, error, undefined, error === 'invalid_transaction' ? parsed.error.issues : undefined);
}
