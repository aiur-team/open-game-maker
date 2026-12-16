import type { DesignDoc, MergeConflict, Patch, SideDelta } from '@ogm/contracts';
import type { Sqlite } from '@ogm/db';
import { PatchTooLargeError, applyResolutions, buildSwitchFrom, sideDelta, validatePatches } from '@ogm/design-log';

import { readChain } from '../design/store.js';

export class UnsafeOfferDelta extends Error {}

function valueAt(doc: DesignDoc, path: Patch['path']): unknown {
  let value: unknown = doc;
  for (const part of path) {
    if (Array.isArray(value)) throw new UnsafeOfferDelta();
    if (typeof value !== 'object' || value === null) return undefined;
    if (!Object.hasOwn(value, part)) return undefined;
    value = (value as Record<string | number, unknown>)[part];
  }
  return value;
}

/** Refuse plans that would need an unoffered parent or traverse an array. */
export function assertOfferTargetSafe(target: DesignDoc, changes: SideDelta): void {
  for (const pointer of Object.keys(changes)) {
    const parts = pointer
      .slice(1)
      .split('/')
      .map((part) => part.replaceAll('~1', '/').replaceAll('~0', '~'));
    let parent: unknown = target;
    for (const part of parts.slice(0, -1)) {
      if (typeof parent !== 'object' || parent === null || Array.isArray(parent)) throw new UnsafeOfferDelta();
      if (!Object.hasOwn(parent, part)) throw new UnsafeOfferDelta();
      parent = (parent as Record<string, unknown>)[part];
    }
    if (typeof parent !== 'object' || parent === null || Array.isArray(parent)) throw new UnsafeOfferDelta();
  }
}

/** Refuse an unusable plan and hide history outside the offered range from conflict cards. */
export function finalizeOfferPlan(plan: { auto: Patch[]; conflicts: MergeConflict[] }): void {
  try {
    const patches = applyResolutions(
      { auto: plan.auto, conflicts: plan.conflicts.map((conflict) => ({ ...conflict, resolution: 'ours' })) },
      [],
    );
    if (!validatePatches(patches).ok) throw new UnsafeOfferDelta();
  } catch (error) {
    if (error instanceof PatchTooLargeError) throw new UnsafeOfferDelta();
    throw error;
  }
  for (const conflict of plan.conflicts) {
    if (typeof conflict.ours === 'object') conflict.ours.before = null;
    if (typeof conflict.theirs === 'object') conflict.theirs.before = null;
  }
}

/** Conflicts depend on what was offered and what the target has, never on the private source baseline. */
export function offerTargetDelta(target: DesignDoc, changes: SideDelta): SideDelta {
  const result: SideDelta = {};
  for (const [pointer, change] of Object.entries(changes)) {
    if (change === 'deleted') {
      result[pointer] = 'deleted';
      continue;
    }
    const path = pointer
      .slice(1)
      .split('/')
      .map((part) => part.replaceAll('~1', '/').replaceAll('~0', '~'));
    const after = valueAt(target, path);
    result[pointer] =
      after === undefined && change.after !== undefined
        ? 'deleted'
        : { path: pointer, before: null, after, txId: 'tx_00000000000000000000000000' };
  }
  return result;
}

/** A private offer may expose only explicit leaf writes from its revision range. */
export function offerSideDelta(
  sqlite: Sqlite,
  _base: DesignDoc,
  end: DesignDoc,
  input: { branchId: string; fromRev: number; toRev: number; buildId: string },
) {
  const chain = readChain(sqlite, input.branchId);
  const history = chain.at(-1)!.txs.filter((transaction) => transaction.rev <= input.toRev);
  const offered = history.filter((transaction) => transaction.rev >= input.fromRev);
  if (offered.some((transaction) => buildSwitchFrom(transaction))) throw new UnsafeOfferDelta();
  const active = offered.filter((transaction) => transaction.baseBuildId === input.buildId);
  const patches = active.flatMap((transaction) => transaction.patches);
  if (
    patches.some(
      (patch) =>
        patch.path.some(
          (part) => typeof part === 'number' || ['__proto__', 'prototype', 'constructor'].includes(part),
        ) ||
        (patch.op !== 'remove' && typeof patch.value === 'object' && patch.value !== null),
    )
  )
    throw new UnsafeOfferDelta();
  for (const patch of patches) {
    const after = valueAt(end, patch.path);
    if (typeof after === 'object' && after !== null) throw new UnsafeOfferDelta();
  }
  return sideDelta(end, active, end, { preserveChunks: true });
}
