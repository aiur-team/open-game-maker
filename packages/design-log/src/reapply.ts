import { isDeepStrictEqual } from 'node:util';

import {
  controlDeclSchema,
  withHostControls,
  type ControlDecl,
  type DesignDoc,
  type GameManifest,
  type OverrideEntry,
  type OverrideKey,
  type Patch,
  type ReapplyReport,
  type WorkingSet,
} from '@ogm/contracts';

import { rebaseThings } from './reapply-things.js';
import { baseValue, switchingTo } from './switch-patches.js';
import { keepTakenBack, type Earlier } from './taken-back.js';
import { validateValue } from './validate.js';

export type ReapplyBuild = { buildId: string; baseDoc: DesignDoc; manifest: GameManifest };
export type ReapplyInput = {
  from: ReapplyBuild;
  to: ReapplyBuild;
  workingSet: WorkingSet;
  /** What the creator's edits on `from` were before, to see what he took back since. */
  earlier?: Earlier | undefined;
  targetControls: readonly string[];
};
export type ReapplyResult = {
  report: ReapplyReport;
  rebased: WorkingSet;
  switchPatches: Patch[];
  switchInverse: Patch[];
  /** Edits of things that the creator took away later. They are lost with the thing, not with the build. */
  gone: OverrideKey[];
};

function controlsFrom(manifest: GameManifest): Map<string, ControlDecl> {
  const parsed = controlDeclSchema.array().safeParse((manifest as Record<string, unknown>).controls ?? []);
  if (!parsed.success) throw parsed.error;
  return new Map(withHostControls(parsed.data).map((control) => [control.id, control]));
}

function allowedValue(control: ControlDecl, value: unknown): unknown {
  switch (control.widget.kind) {
    case 'slider':
      if (typeof value !== 'number' || !Number.isFinite(value)) return control.default;
      return Math.min(control.widget.max, Math.max(control.widget.min, value));
    case 'count':
      if (typeof value !== 'number' || !Number.isFinite(value)) return control.default;
      return Math.min(control.widget.max, Math.max(control.widget.min, Math.round(value)));
    default:
      return control.default;
  }
}

function drop(report: ReapplyReport, entry: OverrideEntry, reason: ReapplyReport['dropped'][number]['reason']): void {
  report.dropped.push({ key: entry.key, reason });
}

function cleanEntry(entry: OverrideEntry, changes: Partial<OverrideEntry>): OverrideEntry {
  const result = { ...entry, ...changes };
  if (!Object.hasOwn(changes, 'reason')) delete result.reason;
  return result;
}

export function reapply(input: ReapplyInput): ReapplyResult {
  const controls = controlsFrom(input.to.manifest);
  const aliases = input.to.manifest.overrides.aliases;
  const retired = new Set(input.to.manifest.overrides.retired);
  const isNewBuild = input.from.buildId !== input.to.buildId;
  const migrate = new Set(input.to.manifest.overrides.migrate ?? []);
  const targetControls = new Set(input.targetControls);
  const { entries, entityOps } = keepTakenBack(
    input.workingSet,
    input.earlier ?? { edits: [] },
    input.from.baseDoc,
    input.to.baseDoc,
    (id) => controls.get(id)?.default,
  );
  const fromRelease = input.earlier?.source !== undefined;
  const rebasedEntityOps = rebaseThings(entityOps, input.from.baseDoc, input.to.baseDoc, fromRelease);
  const report: ReapplyReport = {
    gameId: input.workingSet.gameId,
    branchId: input.workingSet.branchId,
    fromBuildId: input.from.buildId,
    toBuildId: input.to.buildId,
    carried: [],
    renamed: [],
    needsChoice: [],
    conflicts: [],
    dropped: [],
  };
  const gone: OverrideKey[] = [];
  const rebasedEntries = {} as Record<OverrideKey, OverrideEntry>;

  for (const original of Object.values(entries).sort((left, right) => left.key.localeCompare(right.key))) {
    const aliasedControl = aliases[original.controlId];
    const controlId = aliasedControl ?? original.controlId;
    const key = `${controlId}@${original.targetId}` as OverrideKey;
    const entry = cleanEntry(original, { key, controlId });
    const wasRenamed = aliasedControl !== undefined;

    if (wasRenamed) report.renamed.push({ from: original.key, to: key });
    if (targetControls.has(original.controlId) || targetControls.has(controlId)) {
      drop(report, entry, 'superseded_by_job');
      continue;
    }
    const targetExists =
      entry.targetId === 'global' ||
      rebasedEntityOps[entry.targetId]?.kind === 'create' ||
      (input.to.baseDoc.entities[entry.targetId] !== undefined && rebasedEntityOps[entry.targetId]?.kind !== 'delete');
    if (!targetExists) {
      const before = input.workingSet.entityOps[original.targetId]?.kind;
      const was = before === undefined ? input.from.baseDoc.entities[original.targetId] : before === 'create';
      if (was) drop(report, entry, 'target_removed');
      else gone.push(entry.key);
      continue;
    }
    const control = controls.get(controlId);
    if (control === undefined || retired.has(original.controlId) || retired.has(controlId)) {
      drop(report, entry, 'control_removed');
      continue;
    }

    const builder = baseValue(input.to.baseDoc, controlId, entry.targetId) ?? null;
    if (isNewBuild && (migrate.has(original.controlId) || migrate.has(controlId))) {
      report.needsChoice.push({ key, mine: entry.value, allowed: control.default });
      rebasedEntries[key] = cleanEntry(entry, {
        baseValueAtEdit: builder,
        status: 'needs_choice',
        reason: 'migration_failed',
      });
      continue;
    }
    if (!validateValue(control, entry.value).ok) {
      report.needsChoice.push({ key, mine: entry.value, allowed: allowedValue(control, entry.value) });
      rebasedEntries[key] = cleanEntry(entry, {
        baseValueAtEdit: builder,
        status: 'needs_choice',
        reason: 'value_invalid',
      });
      continue;
    }

    /* The build can't have changed what it never had. */
    const isOwn = entry.targetId !== 'global' && input.to.baseDoc.entities[entry.targetId] === undefined;
    if (isOwn || isDeepStrictEqual(builder, original.baseValueAtEdit) || isDeepStrictEqual(builder, entry.value)) {
      if (!wasRenamed) report.carried.push(key);
      rebasedEntries[key] = cleanEntry(entry, { baseValueAtEdit: builder, status: wasRenamed ? 'renamed' : 'carried' });
      continue;
    }

    report.conflicts.push({ key, mine: entry.value, builder });
    rebasedEntries[key] = cleanEntry(entry, {
      baseValueAtEdit: builder,
      status: 'conflict',
      reason: 'builder_changed',
    });
  }

  report.carried.sort();
  report.renamed.sort((left, right) => left.from.localeCompare(right.from));
  report.needsChoice.sort((left, right) => left.key.localeCompare(right.key));
  report.conflicts.sort((left, right) => left.key.localeCompare(right.key));
  report.dropped.sort((left, right) => left.key.localeCompare(right.key));

  return {
    report,
    rebased: {
      ...input.workingSet,
      buildId: input.to.buildId,
      entries: rebasedEntries,
      entityOps: rebasedEntityOps,
    },
    ...switchingTo(input.to.baseDoc, rebasedEntityOps, rebasedEntries),
    gone,
  };
}
