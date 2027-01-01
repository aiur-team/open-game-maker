import { randomUUID } from 'node:crypto';
import { Hono } from 'hono';
import { z } from 'zod';
import {
  controlDeclSchema,
  StableIdSchema,
  type EditorCommand,
  type Entity,
  type Patch,
  type OverrideKey,
} from '@ogm/contracts';
import { apply, canonical, fold, makeTransaction, reduce, validateCommands, validatePatches } from '@ogm/design-log';
import { authorizedGame } from '../games/authorize.js';
import { requirePrincipal } from '../app/principal.js';
import { parseBody } from '../app/validate.js';
import { HttpError } from '../app/errors.js';
import type { ApiBindings } from '../app/types.js';
import { getDesignRuntime } from '../design/routes.js';
import { effectiveTransactions } from '../design/reapply.js';
import { snapshotAt } from '../design/snapshot.js';
import {
  appendTransaction,
  BranchArchived,
  BranchNotFound,
  readChain,
  resolveBranch,
  StaleBaseRev,
} from '../design/store.js';
import { LeaseMismatch } from '../design/lease.js';
import { liveVersion, withPlaced } from './baseline.js';

export const prefix = '/api/v1';
const reset = z
  .object({
    op: z.literal('reset'),
    control: z.string().min(1).max(64),
    targets: z.union([z.literal('global'), z.array(StableIdSchema).min(1).max(200)]),
  })
  .strict();
const bodySchema = z
  .object({
    baseRev: z.number().int().nonnegative(),
    leaseToken: z.number().int().positive(),
    sessionId: z.string().trim().min(1).max(200),
    groups: z
      .array(
        z
          .object({
            controlId: z.string().min(1).max(64),
            prefab: z.string().min(1).max(200),
            entityIds: z.array(StableIdSchema).min(1).max(200),
          })
          .strict(),
      )
      .min(1)
      .max(20),
    resets: z.array(reset).max(200).default([]),
  })
  .strict();

const routes = new Hono<ApiBindings>()
  .get('/games/:gameId/branches/:branch/editor/baseline', async (c) => {
    requirePrincipal(c, ['user']);
    const game = authorizedGame(c, 'game.edit');
    const deps = c.get('deps');
    const branchName = c.req.param('branch');
    if (!branchName) throw new HttpError(400, 'invalid_request');
    let branch;
    try {
      branch = resolveBranch(deps.sqlite, game.id, branchName);
    } catch (error) {
      if (error instanceof BranchNotFound) throw new HttpError(404, 'branch_not_found');
      throw error;
    }
    if (!branch.latestBuildId) throw new HttpError(409, 'build_required');
    const { source } = getDesignRuntime(deps);
    const base = await source.load(game.id, branch.latestBuildId);
    const version = await liveVersion(deps, source, game, branch);
    const current = resolveBranch(deps.sqlite, game.id, branchName);
    if (current.headRev !== branch.headRev || current.latestBuildId !== branch.latestBuildId)
      return c.json({ headRev: current.headRev }, 409);
    const working = reduce({
      gameId: game.id,
      branchId: branch.id,
      buildId: branch.latestBuildId,
      baseDoc: base,
      txs: effectiveTransactions(readChain(deps.sqlite, branch.id)),
    });
    return c.json({
      rev: branch.headRev,
      buildId: branch.latestBuildId,
      doc: withPlaced(base, working),
      overrides: Object.keys(working.entries).sort(),
      ...version,
    });
  })
  .post('/games/:gameId/branches/:branch/editor/instance-count/reset', async (c) => {
    const principal = requirePrincipal(c, ['user']);
    const game = authorizedGame(c, 'game.edit');
    const body = await parseBody(c, bodySchema);
    const deps = c.get('deps');
    const branchName = c.req.param('branch');
    if (!branchName) throw new HttpError(400, 'invalid_request');
    let branch;
    try {
      branch = resolveBranch(deps.sqlite, game.id, branchName);
    } catch (error) {
      if (error instanceof BranchNotFound) throw new HttpError(404, 'branch_not_found');
      throw error;
    }
    if (branch.headRev !== body.baseRev) return c.json({ headRev: branch.headRev }, 409);
    if (!branch.latestBuildId) throw new HttpError(409, 'build_required');
    const runtime = getDesignRuntime(deps);
    const [base, head, manifest] = await Promise.all([
      runtime.source.load(game.id, branch.latestBuildId),
      snapshotAt(deps.sqlite, runtime.source, branch.id),
      runtime.source.manifest(game.id, branch.latestBuildId),
    ]);
    if (head.rev !== body.baseRev || head.buildId !== branch.latestBuildId) return c.json({ headRev: head.rev }, 409);
    const parsedControls = z.array(controlDeclSchema).safeParse((manifest as Record<string, unknown>).controls ?? []);
    if (!parsedControls.success) throw new HttpError(422, 'build_manifest_invalid');
    const controls = parsedControls.data;
    const allIds = new Set<string>();
    for (const group of body.groups) {
      const count = controls.find((control) => control.id === group.controlId);
      if (!count || count.scope !== 'prefab' || count.widget.kind !== 'count' || count.widget.semantics !== 'instances')
        throw new HttpError(422, 'unsupported_count_scope');
      if (count.widget.prefab !== undefined && count.widget.prefab !== group.prefab)
        throw new HttpError(422, 'prefab_mismatch');
      if (
        Object.keys(base.entities).some((id) => {
          const original = base.entities[id];
          const current = head.doc.entities[id];
          return (
            original &&
            current &&
            original.prefab !== current.prefab &&
            (original.prefab === group.prefab || current.prefab === group.prefab)
          );
        })
      )
        throw new HttpError(409, 'membership_changed');
      const expected = new Set(
        [...Object.keys(base.entities), ...Object.keys(head.doc.entities)].filter((id) => {
          const original = base.entities[id];
          const current = head.doc.entities[id];
          return !!original !== !!current && (original ?? current)?.prefab === group.prefab;
        }),
      );
      if (
        new Set(group.entityIds).size !== group.entityIds.length ||
        expected.size !== group.entityIds.length ||
        group.entityIds.some((id) => !expected.has(id) || allIds.has(id))
      )
        throw new HttpError(409, 'membership_changed');
      for (const id of group.entityIds) allIds.add(id);
    }
    if (allIds.size > 200) throw new HttpError(422, 'too_many_entities');
    const entityIds = [...allIds];
    const chain = readChain(deps.sqlite, branch.id);
    const txs = effectiveTransactions(chain);
    const prior = reduce({ gameId: game.id, branchId: branch.id, buildId: branch.latestBuildId, baseDoc: base, txs });
    const resetToken = randomUUID();
    const membershipCommands: EditorCommand[] = entityIds.map((entityId) => ({
      op: 'invoke',
      command: 'entity.reset',
      args: { entityId, resetToken },
    }));
    if (!txs.length) throw new HttpError(409, 'membership_changed');
    const synthetic = {
      ...txs.at(-1)!,
      id: 'tx_00000000000000000000000000',
      gameId: game.id,
      branchId: branch.id,
      rev: (txs.at(-1)?.rev ?? 0) + 1,
      baseRev: txs.at(-1)?.rev ?? 0,
      baseBuildId: branch.latestBuildId,
      commands: membershipCommands,
      patches: [],
      inverse: [],
    };
    const after = fold(
      base,
      reduce({
        gameId: game.id,
        branchId: branch.id,
        buildId: branch.latestBuildId,
        baseDoc: base,
        txs: [...txs, synthetic],
      }),
    ).doc;
    const patches: Patch[] = [];
    const inverse: Patch[] = [];
    const inverseCommands: EditorCommand[] = [];
    for (const id of entityIds) {
      const oldEntity = head.doc.entities[id];
      const nextEntity = after.entities[id];
      if (oldEntity && !nextEntity) {
        patches.push({ op: 'remove', path: ['entities', id] });
        inverse.unshift({ op: 'add', path: ['entities', id], value: oldEntity });
        inverseCommands.unshift({
          op: 'invoke',
          command: 'entity.restore',
          args: { entityId: id, resetToken },
        });
      } else if (!oldEntity && nextEntity) {
        const removal = [...txs]
          .reverse()
          .find((tx) =>
            tx.patches.some(
              (patch) =>
                patch.op === 'remove' &&
                patch.path.length === 2 &&
                patch.path[0] === 'entities' &&
                patch.path[1] === id,
            ),
          );
        const deleted = removal?.inverse.find(
          (patch) =>
            patch.path.length === 2 &&
            patch.path[0] === 'entities' &&
            patch.path[1] === id &&
            (patch.op === 'add' || patch.op === 'replace'),
        )?.value as Entity | undefined;
        if (!deleted || canonical(deleted) !== canonical(nextEntity))
          throw new HttpError(409, 'cannot_restore_entity_without_losing_edits');
        patches.push({ op: 'add', path: ['entities', id], value: nextEntity });
        inverse.unshift({ op: 'remove', path: ['entities', id] });
        inverseCommands.unshift({ op: 'invoke', command: 'entity.delete', args: { entityId: id } });
      } else throw new HttpError(409, 'membership_changed');
    }
    const interim = apply(head.doc, patches);
    const removed = new Set(entityIds.filter((id) => head.doc.entities[id] && !interim.entities[id]));
    const activeResets: typeof body.resets = [];
    const removedResets: typeof body.resets = [];
    for (const item of body.resets) {
      if (item.targets === 'global') activeResets.push(item);
      else {
        const active = item.targets.filter((target) => !removed.has(target));
        const gone = item.targets.filter((target) => removed.has(target));
        if (active.length) activeResets.push({ ...item, targets: active });
        if (gone.length) removedResets.push({ ...item, targets: gone });
      }
    }
    const removedChecked = validateCommands(controls, head.doc, removedResets);
    if (!removedChecked.ok) throw new HttpError(422, 'invalid_transaction', undefined, removedChecked.errors);
    const checked = validateCommands(controls, interim, activeResets);
    if (!checked.ok) throw new HttpError(422, 'invalid_transaction', undefined, checked.errors);
    const baseValues: Record<string, unknown> = {};
    const resetKeys = new Set<string>();
    for (const item of activeResets)
      for (const target of item.targets === 'global' ? ['global'] : item.targets) {
        const key = `${item.control}@${target}`;
        if (resetKeys.has(key)) throw new HttpError(422, 'duplicate_reset');
        resetKeys.add(key);
        const operation = prior.entityOps[target];
        baseValues[key] =
          target === 'global'
            ? base.globals[item.control]
            : base.entities[target]
              ? base.entities[target].props[item.control]
              : operation?.kind === 'create'
                ? operation.props[item.control]
                : undefined;
        const entry = prior.entries[key as OverrideKey];
        const current =
          target === 'global' ? interim.globals[item.control] : interim.entities[target]?.props[item.control];
        const expectedValue = entry ? entry.value : baseValues[key];
        if (
          current === undefined
            ? expectedValue !== undefined
            : expectedValue === undefined || canonical(current) !== canonical(expectedValue)
        )
          throw new HttpError(409, 'cannot_restore_override_without_losing_edits');
        inverseCommands.push(
          entry
            ? {
                op: 'set',
                control: item.control,
                targets: target === 'global' ? 'global' : [target],
                value: entry.value,
              }
            : { op: 'reset', control: item.control, targets: target === 'global' ? 'global' : [target] },
        );
      }
    const valueDraft = makeTransaction(interim, activeResets, { baseValues });
    const together = validateCommands(controls, interim, activeResets, valueDraft.doc);
    if (!together.ok) throw new HttpError(422, 'invalid_transaction', undefined, together.errors);
    patches.push(...valueDraft.patches);
    inverse.unshift(...valueDraft.inverse);
    try {
      for (const candidate of [patches, inverse]) {
        if (!validatePatches(candidate).ok) throw new HttpError(422, 'invalid_transaction');
      }
    } catch (error) {
      if (error instanceof HttpError) throw error;
      throw new HttpError(413, 'patch_too_large');
    }
    try {
      const transaction = appendTransaction(deps.sqlite, {
        gameId: game.id,
        branchId: branch.id,
        baseRev: body.baseRev,
        leaseToken: body.leaseToken,
        sessionId: body.sessionId,
        actor: principal.userId,
        kind: 'manual',
        label: 'Reverted tuning',
        baseBuildId: branch.latestBuildId,
        commands: [...membershipCommands, ...activeResets],
        patches,
        inverse,
      });
      runtime.stream.publish(branch.id, transaction);
      return c.json({ transaction, doc: valueDraft.doc, inverseCommands });
    } catch (error) {
      if (error instanceof StaleBaseRev) return c.json({ headRev: error.headRev }, 409);
      if (error instanceof LeaseMismatch) return c.json({ holder: 'other-session' }, 423);
      if (error instanceof BranchArchived) throw new HttpError(409, 'branch_archived');
      throw error;
    }
  });
export default routes;
