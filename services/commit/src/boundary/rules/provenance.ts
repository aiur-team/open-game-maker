import { verifyProvenance } from '@ogm/asset-cards';

import type { BoundaryRule } from '../types.js';

/**
 * An agent-made asset's lock record is the game's own assertion: it clears only with a host grant bound to this game,
 * the asset's bytes and record, and the actual audience (#3215). A draft change may still carry a placeholder-only
 * record while its evidence is gathered.
 */
export const provenanceRule: BoundaryRule = (input) => {
  const entries = input.lockfile?.assets ?? [];
  if (!entries.some((entry) => entry.provenance)) return [];
  const evidence = input.provenance ?? { game: undefined, sources: new Map(), grants: undefined };
  const privateGame = input.lockfile?.audience !== 'public' && input.visibility === 'private';
  const drafting = new Set(
    input.mode === 'diff' && input.draft
      ? entries.filter((entry) => !entry.rights.uses.includes('in-game')).map((entry) => entry.id)
      : [],
  );
  return verifyProvenance({
    ...evidence,
    entries,
    operation: 'embed',
    audience: privateGame ? 'private' : 'public',
  })
    .filter((finding) => !drafting.has(finding.id))
    .map(({ id, path, detail, fix }) => ({ code: 'rights', path, detail: `${id}: ${detail}. Try: ${fix}` }));
};
