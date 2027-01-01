import type { ControlDecl, DesignDoc, EditorCommand, Entity } from '@ogm/contracts/browser';

import { fitCurve } from '@ogm/design-log/browser';

import { controlContext, type ControlContext } from './control-context';

export type PanelChange = {
  context: ControlContext;
  resets: EditorCommand[];
  baseValues: Record<string, unknown>;
  effectiveBaseValues?: Record<string, unknown>;
  structural?: { controlId: string; prefab: string; entityIds: string[] };
  values: { targets: 'global' | string[]; value: unknown }[];
};

type PanelValues = {
  controls: readonly ControlDecl[];
  doc: DesignDoc;
  shipped: DesignDoc;
  propertyBaseline?: DesignDoc;
  overrideKeys?: string[];
  /** Values the live version has of its own: a reset sets them, since taking the edit away gives the build's value. */
  liveKeys?: readonly string[];
  selectedIds: readonly string[];
  /** The entity whose controls show; the last one picked stands in for a deleted one. */
  selectedEntity?: Entity;
  lastEntity?: Entity;
  /** What the running game reports for a control, shown in place of the saved value. */
  liveValues?: Record<string, unknown>;
};

/** The controls a panel shows, and every value that differs from the shipped default. */
export function panelChanges({
  controls,
  doc,
  shipped,
  propertyBaseline = shipped,
  overrideKeys = [],
  liveKeys = [],
  selectedIds,
  selectedEntity,
  lastEntity,
  liveValues,
}: PanelValues): { active: PanelChange[]; changed: PanelChange[]; activeChanged: PanelChange[] } {
  const entities = Object.values(doc.entities);
  const shippedEntities = Object.values(shipped.entities);
  const active: PanelChange[] = [];
  const changes: PanelChange[] = [];
  for (const control of controls) {
    const structuralCount =
      control.widget.kind === 'count' && control.widget.semantics === 'instances' && control.scope === 'prefab';
    const prefab = structuralCount && control.widget.kind === 'count' ? control.widget.prefab : undefined;
    const shippedCandidates = structuralCount
      ? shippedEntities.filter((entity) => !prefab || entity.prefab === prefab)
      : [];
    const candidatePrefabs = new Set(shippedCandidates.map((entity) => entity.prefab));
    const fallback = candidatePrefabs.size === 1 ? shippedCandidates[0] : undefined;
    const selectedContext = controlContext(
      control,
      doc,
      (selectedEntity && (!prefab || selectedEntity.prefab === prefab) ? selectedEntity : undefined) ??
        (structuralCount &&
        lastEntity &&
        selectedIds.includes(lastEntity.id) &&
        (!prefab || lastEntity.prefab === prefab)
          ? lastEntity
          : fallback),
    );
    if (selectedContext) {
      const value = liveValues?.[control.id];
      active.push({
        ...makePanelChange(control, selectedContext, doc, shipped, propertyBaseline, liveKeys),
        context: value === undefined ? selectedContext : { ...selectedContext, value },
      });
    }

    if (structuralCount) {
      const byPrefab = new Map<string, (typeof entities)[number]>();
      for (const entity of [...entities, ...shippedEntities]) {
        if (!prefab || entity.prefab === prefab) byPrefab.set(entity.prefab, entity);
      }
      for (const entity of byPrefab.values()) {
        const context = controlContext(control, doc, entity);
        if (context) changes.push(makePanelChange(control, context, doc, shipped, propertyBaseline, liveKeys));
      }
    } else if (control.scope === 'global') {
      if (selectedContext)
        changes.push(makePanelChange(control, selectedContext, doc, shipped, propertyBaseline, liveKeys));
    } else if (control.scope === 'instance') {
      for (const entity of entities) {
        const context = controlContext(control, doc, entity);
        if (context) changes.push(makePanelChange(control, context, doc, shipped, propertyBaseline, liveKeys));
      }
    } else if (control.scope === 'prefab') {
      const seen = new Set<string>();
      for (const entity of entities) {
        if (seen.has(entity.prefab)) continue;
        seen.add(entity.prefab);
        const context = controlContext(control, doc, entity);
        if (context) changes.push(makePanelChange(control, context, doc, shipped, propertyBaseline, liveKeys));
      }
    } else if (entities[0]) {
      const context = controlContext(control, doc, entities[0]);
      if (context) changes.push(makePanelChange(control, context, doc, shipped, propertyBaseline, liveKeys));
    }
  }
  const differs = (change: PanelChange) => isPanelChange(change, overrideKeys);
  return { active, changed: changes.filter(differs), activeChanged: active.filter(differs) };
}

function makePanelChange(
  control: ControlDecl,
  context: ControlContext,
  doc: DesignDoc,
  shipped: DesignDoc,
  propertyBaseline: DesignDoc,
  liveKeys: readonly string[],
): PanelChange {
  if (
    control.widget.kind === 'count' &&
    control.widget.semantics === 'instances' &&
    control.scope === 'prefab' &&
    context.prefab
  ) {
    const current = Object.values(doc.entities)
      .filter((entity) => entity.prefab === context.prefab)
      .map((entity) => entity.id);
    const baseline = Object.values(shipped.entities)
      .filter((entity) => entity.prefab === context.prefab)
      .map((entity) => entity.id);
    const entityIds = [
      ...current.filter((id) => !baseline.includes(id)),
      ...baseline.filter((id) => !current.includes(id)),
    ];
    return {
      context,
      values: [{ targets: entityIds, value: current.length }],
      resets: [],
      baseValues: {},
      structural: { controlId: control.id, prefab: context.prefab, entityIds },
    };
  }
  const targets = context.targets === 'global' ? ['global' as const] : context.targets;
  const values = targets.map((id) => {
    const current =
      id === 'global' ? context : controlContext({ ...control, scope: 'instance' }, doc, doc.entities[id]);
    return { targets: id === 'global' ? ('global' as const) : [id], value: current ? current.value : control.default };
  });
  const baseValues: Record<string, unknown> = {};
  const effectiveBaseValues: Record<string, unknown> = {};
  const resets: EditorCommand[] = targets.map((id) => {
    baseValues[`${control.id}@${id}`] =
      id === 'global' ? propertyBaseline.globals[control.id] : propertyBaseline.entities[id]?.props[control.id];
    const baselineContext =
      id === 'global'
        ? controlContext(control, propertyBaseline, undefined)
        : controlContext({ ...control, scope: 'instance' }, propertyBaseline, propertyBaseline.entities[id]);
    effectiveBaseValues[`${control.id}@${id}`] = baselineContext ? baselineContext.value : control.default;
    const key = `${control.id}@${id}`;
    const target = { control: control.id, targets: id === 'global' ? ('global' as const) : [id] };
    return liveKeys.includes(key) && baselineContext
      ? { op: 'set', ...target, value: baselineContext.value }
      : { op: 'reset', ...target };
  });
  return { context, values, resets, baseValues, effectiveBaseValues };
}

/** A curve that only follows the setting for its length is not changed itself. This is its base at the length of `value`. */
export function fittedCurve({ widget }: ControlDecl, base: unknown, value: unknown): number[] | undefined {
  const follows = widget.kind === 'curve' && typeof widget.length !== 'number';
  return follows && Array.isArray(base) && base.length && Array.isArray(value)
    ? fitCurve(base as number[], value.length)
    : undefined;
}

function isPanelChange(
  { context, values, baseValues, effectiveBaseValues, structural }: PanelChange,
  overrideKeys: string[],
): boolean {
  if (structural) return structural.entityIds.length > 0;
  if (context.control.widget.kind === 'count' && context.control.widget.semantics === 'instances') return false;
  return values.some((value) => {
    const key = `${context.control.id}@${value.targets === 'global' ? 'global' : value.targets[0]}`;
    const given = effectiveBaseValues?.[key] ?? baseValues[key];
    const base = given === undefined ? context.control.default : given;
    const fitted = fittedCurve(context.control, base, value.value);
    if (!fitted && overrideKeys.includes(key)) return true;
    return JSON.stringify(value.value) !== JSON.stringify(fitted ?? base);
  });
}
