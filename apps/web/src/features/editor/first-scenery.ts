import { getDesignSnapshot, NO_BUILD_ID, postTransaction, type DesignSnapshot, type ScenerySource } from './api';
import { bootstrapScenery } from './scenery-bootstrap';
import { toTransactionBody } from './transactions';

/** The scenery that a branch without a build begins with, or the design of a build that has come meanwhile. */
export async function firstScenery(
  gameId: string,
  branch: string,
  { scene }: ScenerySource,
  sessionId: string,
  leaseToken: number,
): Promise<DesignSnapshot> {
  const initial = await getDesignSnapshot(gameId, branch);
  const intent = initial.buildId === NO_BUILD_ID ? await bootstrapScenery(initial.doc, scene) : undefined;
  if (!intent) return initial;
  const body = toTransactionBody(intent, { baseRev: initial.rev, leaseToken, baseBuildId: NO_BUILD_ID, sessionId });
  const saved = await postTransaction(gameId, branch, body);
  if (!saved.ok) throw new Error('initial scenery could not be saved');
  return { ...initial, rev: saved.rev, doc: intent.doc };
}
