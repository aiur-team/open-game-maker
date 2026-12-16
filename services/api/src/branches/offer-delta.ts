import type { DesignDoc, MergeConflict, Patch, SideDelta, Transaction } from '@ogm/contracts';
import type { Sqlite } from '@ogm/db';
import { PatchTooLargeError, applyResolutions, buildSwitchFrom, sideDelta, validatePatches } from '@ogm/design-log';

import { readChain } from '../design/store.js';
import { EMPTY_BUILD_ID } from '../design/snapshot.js';

export class UnsafeOfferDelta extends Error {}

function trustedSwitch(transaction: Transaction) {
  const markers = transaction.commands.filter(
    (command) => command.op === 'invoke' && command.command === 'build.switch',
  );
  if (markers.length === 0) return undefined;
  const switched = buildSwitchFrom(transaction);
  if (
    markers.length !== 1 ||
    !switched ||
    transaction.kind !== 'system' ||
    transaction.actor !== 'system:builder' ||
    switched.from === switched.to ||
    transaction.baseBuildId !== switched.to
  )
    throw new UnsafeOfferDelta();
  return switched;
}

/** Check all switches used to rewind a source build, including those after the offered range. */
export function assertOfferBuildHistory(sqlite: Sqlite, branchId: string, baseRevision: number): void {
  const leaf = readChain(sqlite, branchId).at(-1)!;
  let current = leaf.branch.latestBuildId ?? EMPTY_BUILD_ID;
  for (const transaction of [...leaf.txs].sort((left, right) => right.rev - left.rev)) {
    if (transaction.rev <= baseRevision) break;
    const switched = trustedSwitch(transaction);
    if (!switched) continue;
    if (switched.to !== current) throw new UnsafeOfferDelta();
    current = switched.from;
  }
}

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
  input: { branchId: string; fromRev: number; toRev: number; buildId: string; baseBuildId?: string | null },
) {
  const chain = readChain(sqlite, input.branchId);
  const history = chain.at(-1)!.txs.filter((transaction) => transaction.rev <= input.toRev);
  const offered = history.filter((transaction) => transaction.rev >= input.fromRev);
  const hasSwitch = offered.some((transaction) =>
    transaction.commands.some((command) => command.op === 'invoke' && command.command === 'build.switch'),
  );
  if (hasSwitch && input.baseBuildId === undefined) throw new UnsafeOfferDelta();
  let current = input.baseBuildId ?? EMPTY_BUILD_ID;
  const active = offered.filter((transaction) => {
    const switched = trustedSwitch(transaction);
    if (switched) {
      if (switched.from !== current) throw new UnsafeOfferDelta();
      current = switched.to;
      return false;
    }
    if (hasSwitch && transaction.baseBuildId !== current) throw new UnsafeOfferDelta();
    return hasSwitch || transaction.baseBuildId === input.buildId;
  });
  if (hasSwitch && current !== input.buildId) throw new UnsafeOfferDelta();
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
  if (hasSwitch) {
    // A build switch can reapply older private overrides. Only explicit writes in this offer may leave the source.
    // If a rebase changed or dropped one, fail instead of substituting a value from outside the offered range.
    const latest = new Map(patches.map((patch) => [JSON.stringify(patch.path), patch]));
    for (const patch of latest.values()) {
      let parent: unknown = end;
      for (const part of patch.path.slice(0, -1)) {
        if (typeof parent !== 'object' || parent === null || Array.isArray(parent) || !Object.hasOwn(parent, part))
          throw new UnsafeOfferDelta();
        parent = (parent as Record<string | number, unknown>)[part];
      }
      if (typeof parent !== 'object' || parent === null || Array.isArray(parent)) throw new UnsafeOfferDelta();
      const after = valueAt(end, patch.path);
      if (patch.op === 'remove' ? after !== undefined : !Object.is(after, patch.value)) throw new UnsafeOfferDelta();
    }
  }
  return sideDelta(end, active, end, { preserveChunks: true });
}
