import { isDeepStrictEqual } from 'node:util';

import {
  controlDeclSchema,
  withHostControls,
  type ControlDecl,
  type DesignDoc,
  type EntityOverride,
  type GameManifest,
  type OverrideEntry,
  type OverrideKey,
  type Patch,
  type ReapplyReport,
  type WorkingSet,
} from '@ogm/contracts';

import { rebaseThings } from './reapply-things.js';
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

function baseValue(doc: DesignDoc, controlId: string, targetId: OverrideEntry['targetId']): unknown {
  return targetId === 'global' ? doc.globals[controlId] : doc.entities[targetId]?.props[controlId];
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

function propertyPath(targetId: OverrideEntry['targetId'], controlId: string): Patch['path'] {
  return targetId === 'global' ? ['globals', controlId] : ['entities', targetId, 'props', controlId];
}

function appendSetPatch(patches: Patch[], inverse: Patch[], doc: DesignDoc, entry: OverrideEntry): void {
  const current = baseValue(doc, entry.controlId, entry.targetId);
  const path = propertyPath(entry.targetId, entry.controlId);
  patches.push({ op: current === undefined ? 'add' : 'replace', path, value: entry.value });
  inverse.unshift(
    current === undefined ? { op: 'remove', path } : { op: 'replace', path, value: structuredClone(current) },
  );
  if (entry.targetId === 'global') doc.globals[entry.controlId] = structuredClone(entry.value);
  else doc.entities[entry.targetId]!.props[entry.controlId] = structuredClone(entry.value);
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
      const before = entityOps[original.targetId]?.kind;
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

  const patches: Patch[] = [];
  const inverse: Patch[] = [];
  const nextDoc = structuredClone(input.to.baseDoc);
  for (const operation of Object.values(rebasedEntityOps).filter(
    (candidate): candidate is Extract<EntityOverride, { kind: 'create' }> => candidate.kind === 'create',
  )) {
    const previous = nextDoc.entities[operation.entityId];
    const entity = {
      ...(previous ?? { origin: 'creator' as const }),
      id: operation.entityId,
      prefab: operation.prefab,
      level: operation.parent,
      props: structuredClone(operation.props),
    };
    const path: Patch['path'] = ['entities', operation.entityId];
    patches.push({ op: previous === undefined ? 'add' : 'replace', path, value: entity });
    inverse.unshift(
      previous === undefined ? { op: 'remove', path } : { op: 'replace', path, value: structuredClone(previous) },
    );
    nextDoc.entities[operation.entityId] = entity;
  }
  for (const operation of Object.values(rebasedEntityOps).filter(
    (candidate): candidate is Extract<EntityOverride, { kind: 'delete' }> => candidate.kind === 'delete',
  )) {
    const previous = nextDoc.entities[operation.entityId];
    if (previous === undefined) continue;
    const path: Patch['path'] = ['entities', operation.entityId];
    patches.push({ op: 'remove', path });
    inverse.unshift({ op: 'add', path, value: structuredClone(previous) });
    delete nextDoc.entities[operation.entityId];
  }
  for (const entry of Object.values(rebasedEntries).sort((left, right) => left.key.localeCompare(right.key))) {
    if (entry.status !== 'needs_choice') appendSetPatch(patches, inverse, nextDoc, entry);
  }

  return {
    report,
    rebased: {
      ...input.workingSet,
      buildId: input.to.buildId,
      entries: rebasedEntries,
      entityOps: rebasedEntityOps,
    },
    switchPatches: patches,
    switchInverse: inverse,
    gone,
  };
}
