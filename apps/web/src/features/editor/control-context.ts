import { thingOf, type ControlDecl, type DesignDoc, type EditorCommand, type Entity } from '@ogm/contracts/browser';

import { isSoundSlot } from './asset-slots';

export type ControlContext = {
  control: ControlDecl;
  targets: Extract<EditorCommand, { op: 'set' }>['targets'];
  value: unknown;
  scopeLabel: string;
  prefab?: string;
};

/** What a control is set to, or its default. Silence is a choice too, in a slot that may be silent. */
function savedValue(control: ControlDecl, saved: unknown): unknown {
  return saved === null && isSoundSlot(control) ? null : (saved ?? control.default);
}

export function controlContext(
  control: ControlDecl,
  doc: DesignDoc,
  selected: Entity | undefined,
): ControlContext | undefined {
  if (control.scope === 'global') {
    return {
      control,
      targets: 'global',
      value: savedValue(control, doc.globals[control.id]),
      scopeLabel: 'Game',
    };
  }
  if (selected === undefined) return undefined;
  if (['scenery.depth', 'scenery.parallax'].includes(control.id) && !selected.prefab.startsWith('scenery:'))
    return undefined;
  if (control.scope === 'instance') {
    const pose = selected.props.pose as { position?: unknown[] } | undefined;
    return {
      control,
      targets: [selected.id],
      value: savedValue(
        control,
        selected.props[control.id] ?? (control.id === 'scenery.depth' ? pose?.position?.[2] : undefined),
      ),
      scopeLabel: `This ${selected.prefab}`,
      prefab: selected.prefab,
    };
  }
  if (control.scope === 'prefab') {
    const targets = Object.values(doc.entities)
      .filter((entity) => entity.prefab === selected.prefab)
      .map((entity) => entity.id);
    return {
      control,
      targets,
      value: savedValue(control, selected.props[control.id]),
      scopeLabel: `All ${selected.prefab}s`,
      prefab: selected.prefab,
    };
  }
  const targets = matchingTargets(doc, control.scope.selector);
  return {
    control,
    targets,
    value: savedValue(control, selected.props[control.id]),
    scopeLabel: 'Matching',
    prefab: selected.prefab,
  };
}

function matchingTargets(
  doc: DesignDoc,
  selector: { tag?: string; prefab?: string; ids?: string[]; where?: Record<string, unknown> },
): string[] {
  return Object.values(doc.entities)
    .filter((entity) => selector.prefab === undefined || entity.prefab === selector.prefab)
    .filter((entity) => selector.ids === undefined || selector.ids.includes(entity.id))
    .filter((entity) => selector.tag === undefined || hasTag(entity, selector.tag))
    .filter((entity) =>
      Object.entries(selector.where ?? {}).every(([key, value]) => Object.is(entity.props[key], value)),
    )
    .map((entity) => entity.id);
}

function hasTag(entity: Entity, tag: string): boolean {
  if (entity.props.tag === tag || thingOf(entity).tags?.includes(tag)) return true;
  return Array.isArray(entity.props.tags) && entity.props.tags.includes(tag);
}
