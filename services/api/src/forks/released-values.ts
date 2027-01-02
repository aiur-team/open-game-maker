import {
  EntityOverrideSchema,
  OverrideEntrySchema,
  type DesignDoc,
  type Patch,
  type Transaction,
} from '@ogm/contracts';
import type { schema } from '@ogm/db';
import { fold } from '@ogm/design-log';

import type { AppDeps } from '../app/types.js';
import { getDesignRuntime } from '../design/routes.js';
import { appendTransaction } from '../design/store.js';

type Snapshot = Pick<
  typeof schema.overrideSnapshots.$inferSelect,
  'gameId' | 'buildId' | 'entriesJson' | 'entityOpsJson'
>;
export type ReleasedValues = Pick<Transaction, 'patches' | 'inverse'>;

/** What the original's maker had changed since the released build. The copy starts on that build, which lacks it. */
export async function readReleasedValues(deps: AppDeps, snapshot: Snapshot): Promise<ReleasedValues> {
  const entries = OverrideEntrySchema.array().parse(JSON.parse(snapshot.entriesJson));
  const things = EntityOverrideSchema.array().parse(JSON.parse(snapshot.entityOpsJson));
  const patches: Patch[] = [];
  const inverse: Patch[] = [];
  if (!entries.length && !things.length) return { patches, inverse };
  const built = await getDesignRuntime(deps).source.load(snapshot.gameId, snapshot.buildId);
  const released = fold(built, {
    entries: Object.fromEntries(entries.map((entry) => [entry.key, entry])),
    entityOps: Object.fromEntries(things.map((thing) => [thing.entityId, thing])),
  }).doc;
  const change = (section: 'globals' | 'entities', id: string) => {
    const [from, to] = [built, released].map((doc: DesignDoc) => doc[section][id]);
    const path: Patch['path'] = [section, id];
    if (to !== undefined) patches.push({ op: from === undefined ? 'add' : 'replace', path, value: to });
    else if (from !== undefined) patches.push({ op: 'remove', path });
    else return;
    if (from === undefined) inverse.push({ op: 'remove', path });
    else inverse.push({ op: to === undefined ? 'add' : 'replace', path, value: from });
  };
  for (const { controlId } of entries.filter(({ targetId }) => targetId === 'global')) change('globals', controlId);
  const changed = [...entries.map(({ targetId }) => targetId), ...things.map(({ entityId }) => entityId)];
  for (const id of new Set(changed.filter((id) => id !== 'global'))) change('entities', id);
  return { patches, inverse };
}

/** Starts the copy's Main with them, as its repository does. */
export function storeReleasedValues(
  deps: AppDeps,
  { patches, inverse }: ReleasedValues,
  copy: { gameId: string; branchId: string; buildId: string; createdAt: string },
): void {
  if (!patches.length) return;
  appendTransaction(
    deps.sqlite,
    {
      ...{ gameId: copy.gameId, branchId: copy.branchId, baseBuildId: copy.buildId },
      ...{ baseRev: 0, leaseToken: 0, actor: 'system', kind: 'system' },
      ...{ label: 'Values from the original', commands: [], patches, inverse },
    },
    { now: new Date(copy.createdAt) },
  );
}
