import type { AppDeps } from '../app/types.js';
import { ReleaseError } from '../releases/errors.js';
import { releaseFailed } from '../releases/release-check-store.js';
import { buildFilesHash, readProof, signProof, type InputProof, type SignedInputProof } from './record.js';

/*
 * The one question every way to players asks: may somebody other than its builder play this build? Asked where a
 * release is written, where a build without a release is served, and in production before a version is taken.
 */

type Kind = InputProof['kind'];
/** What lets a build go out; `parts` never does. */
const KINDS: readonly Kind[] = ['override', 'before', 'check'];
const proofKey = (kind: Kind, buildId: string) => `input-${kind}:${buildId}`;

export function storeProof(deps: AppDeps, proof: InputProof): void {
  const signed = signProof(deps, proof);
  deps.sqlite
    .prepare('INSERT INTO app_meta (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value')
    .run(proofKey(proof.kind, proof.buildId), JSON.stringify(signed));
}

function stored(
  deps: AppDeps,
  kind: Kind,
  buildId: string,
): { proof: InputProof; signed: SignedInputProof } | undefined {
  const row = deps.sqlite
    .prepare<[string], { value: string }>('SELECT value FROM app_meta WHERE key = ?')
    .get(proofKey(kind, buildId));
  if (!row) return undefined;
  let signed: SignedInputProof;
  try {
    signed = JSON.parse(row.value) as SignedInputProof;
  } catch {
    return undefined;
  }
  const proof = readProof(deps, signed);
  /* A genuine record that was copied to another build or another kind still names its own. */
  return proof && proof.kind === kind && proof.buildId === buildId ? { proof, signed } : undefined;
}

/** A genuine record of this kind for this build. A `check` is what the API found when it last played it, passed or not. */
export const proofOf = (deps: AppDeps, kind: Kind, buildId: string): InputProof | undefined =>
  stored(deps, kind, buildId)?.proof;

/** Why people may play this build: a pass, or that they could before the check existed, or the owner's word. */
export function clearance(deps: AppDeps, buildId: string) {
  for (const kind of KINDS) {
    const found = stored(deps, kind, buildId);
    if (found?.proof.passed) return found;
  }
  return undefined;
}

export function cleared(deps: AppDeps, buildId: string): boolean {
  return deps.inputChecks ? deps.inputChecks.cleared(buildId) : clearance(deps, buildId) !== undefined;
}

/** When a build that passed did so, so that whoever plays the one before is not cut off at once. */
export function clearedAt(deps: AppDeps, buildId: string): number | undefined {
  const proof = deps.inputChecks ? undefined : clearance(deps, buildId)?.proof;
  return proof && proof.kind !== 'before' ? Date.parse(proof.at) : undefined;
}

/**
 * Whether players had this build in a version before (`except` leaves out the one that is asked about). Every version
 * passed this gate or is older than it, so going back to one, or a new design on its build, is never stopped here: not
 * by a check that failed later, and not by a lost key.
 */
export function playersHad(deps: AppDeps, gameId: string, buildId: string, except = ''): boolean {
  return deps.sqlite
    .prepare<[string, string, string], { id: string }>(
      'SELECT id FROM releases WHERE game_id = ? AND build_id = ? AND id <> ?',
    )
    .all(gameId, buildId, except)
    .some(({ id }) => !releaseFailed(deps, id));
}

/** Refuses a build that nobody but its builder may play yet. There is no way to turn this off. */
export function requireInputCheck(deps: AppDeps, build: { id: string; gameId: string }): void {
  if (deps.inputChecks) {
    if (deps.inputChecks.cleared(build.id)) return;
  } else {
    const found = clearance(deps, build.id)?.proof;
    if (found && found.gameId === build.gameId && found.files === buildFilesHash(deps, build.gameId, build.id)) return;
  }
  if (playersHad(deps, build.gameId, build.id)) return;
  const failed = proofOf(deps, 'check', build.id)?.passed === false;
  throw new ReleaseError(failed ? 'input_check_failed' : 'input_check_required', 409);
}
