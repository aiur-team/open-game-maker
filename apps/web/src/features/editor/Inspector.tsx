import { useState, type ComponentProps } from 'react';

import type { ControlDecl, DesignDoc, EditorCommand, Entity, PlacementResult } from '@ogm/contracts/browser';

import { Icon } from '../../components/Icon';
import {
  GlassButton,
  GlassInput,
  GlassOrb,
  GlassSegmented,
  GlassSelect,
  GlassSlider,
  GlassSwitch,
} from '../../components/glass';
import { FocusZone } from '../../lib/input';
import { isSoundSlot } from './asset-slots';
import { EDITOR_FOCUS_ZONES } from './focus';
import type { InstanceCountChange } from './instanceCount';

type InspectorProps = {
  doc: DesignDoc;
  selectedIds: readonly string[];
  controls: readonly ControlDecl[];
  editDisabledReason?: string;
  onCommand(command: EditorCommand): void;
  onDelete?(entityId: string): void;
  onDuplicate?(entityId: string): void;
  onInstanceCount?(change: InstanceCountChange): Promise<PlacementResult>;
  onSelect?(ids: string[]): void;
  onPickAsset?(context: ControlContext, opener: HTMLButtonElement): void;
};

export type ControlContext = {
  control: ControlDecl;
  targets: Extract<EditorCommand, { op: 'set' }>['targets'];
  value: unknown;
  scopeLabel: string;
  prefab?: string;
};

export function Inspector({
  doc,
  selectedIds,
  controls,
  editDisabledReason,
  onCommand,
  onDelete,
  onDuplicate,
  onInstanceCount,
  onSelect,
  onPickAsset,
}: InspectorProps) {
  const selected = selectedIds.map((id) => doc.entities[id]).find((entity) => entity !== undefined);
  const visible = controls.flatMap((control) => {
    const context = controlContext(control, doc, selected);
    return context === undefined ? [] : [context];
  });

  return (
    <FocusZone
      id={EDITOR_FOCUS_ZONES.inspector}
      className={`editor-inspector${selected || visible.length > 0 ? ' has-content' : ''}`}
    >
      {!selected && visible.length === 0 ? (
        <div className="inspector-empty">
          <h3>Nothing selected</h3>
          <p>Tap something in your game to change it. Drag it to move it.</p>
          <ul>
            <li>
              <b>R</b> turn
            </li>
            <li>
              <b>Del</b> remove
            </li>
            <li>
              <b>Ctrl+Z</b> undo
            </li>
          </ul>
        </div>
      ) : null}
      {selected ? <h3>{selected.prefab}</h3> : null}
      {selected && (onDelete !== undefined || onDuplicate !== undefined) ? (
        <div className="entity-actions" role="group" aria-label={`This ${selected.prefab}`} title={editDisabledReason}>
          <GlassButton size="sm" disabled={Boolean(editDisabledReason)} onClick={() => onDuplicate?.(selected.id)}>
            Copy
          </GlassButton>
          <GlassButton size="sm" disabled={Boolean(editDisabledReason)} onClick={() => onDelete?.(selected.id)}>
            Remove
          </GlassButton>
        </div>
      ) : null}
      {visible.map((context) => (
        <div className="control-row" key={context.control.id} title={editDisabledReason}>
          <div className="control-heading">
            <span>{context.control.label}</span>
            <small>{context.scopeLabel}</small>
          </div>
          <ControlWidget
            context={context}
            disabled={Boolean(editDisabledReason)}
            onCommand={onCommand}
            onInstanceCount={onInstanceCount}
            onPickAsset={onPickAsset}
          />
        </div>
      ))}
      {doc.globals['scenery.backdrop'] ? (
        <div aria-label="Scene items">
          <h3>Backdrop: {(doc.globals['scenery.backdrop'] as { assetId: string }).assetId}</h3>
          {Object.values(doc.entities)
            .filter((entity) => entity.prefab.startsWith('scenery:'))
            .map((entity) => (
              <GlassButton key={entity.id} size="sm" onClick={() => onSelect?.([entity.id])}>
                {entity.prefab.slice('scenery:'.length)}
              </GlassButton>
            ))}
        </div>
      ) : null}
    </FocusZone>
  );
}

export function ControlWidget({
  context,
  onCommand,
  onInstanceCount,
  onPickAsset,
  sliderState,
  disabled,
}: {
  context: ControlContext;
  onCommand(command: EditorCommand): void;
  onInstanceCount?(change: InstanceCountChange): Promise<PlacementResult>;
  onPickAsset?(context: ControlContext, opener: HTMLButtonElement): void;
  sliderState?: Pick<ComponentProps<typeof GlassSlider>, 'changed' | 'reset'>;
  disabled?: boolean;
}) {
  const { control, targets } = context;
  const [instanceError, setInstanceError] = useState<string>();
  const [changingInstances, setChangingInstances] = useState(false);
  const set = (value: unknown) => onCommand({ op: 'set', control: control.id, targets, value });
  switch (control.widget.kind) {
    case 'asset':
      return (
        <GlassButton
          size="sm"
          // The picker changes one asset. A pool has a list of them.
          disabled={disabled || !onPickAsset || control.widget.list}
          onClick={(event) => onPickAsset?.(context, event.currentTarget)}
        >
          {control.label}
        </GlassButton>
      );
    case 'toggle': {
      const value = context.value === true;
      return (
        <GlassSwitch
          className="toggle-control"
          aria-label={control.label}
          checked={value}
          disabled={disabled}
          onCheckedChange={set}
        />
      );
    }
    case 'slider': {
      const value = numberValue(context.value, control.default, control.widget.min);
      return (
        <GlassSlider
          aria-label={control.label}
          min={control.widget.min}
          max={control.widget.max}
          step={control.widget.step}
          value={value}
          disabled={disabled}
          displayValue={
            sliderState && typeof context.value === 'number'
              ? `${context.value}${control.widget.unit ?? ''}`
              : undefined
          }
          {...sliderState}
          onChange={(event) => set(event.currentTarget.valueAsNumber)}
        />
      );
    }
    case 'count': {
      const instances =
        control.widget.semantics === 'instances' && targets !== 'global' && context.prefab !== undefined;
      const value = instances ? targets.length : numberValue(context.value, control.default, control.widget.min);
      const change = (direction: -1 | 1) => {
        if (!instances) {
          set(value + direction);
          return;
        }
        if (onInstanceCount === undefined || context.prefab === undefined) {
          setInstanceError('Instance editing is unavailable.');
          return;
        }
        setChangingInstances(true);
        void onInstanceCount({ direction, prefab: context.prefab, targetIds: targets })
          .then((result) => setInstanceError(result.ok ? undefined : result.reason))
          .finally(() => setChangingInstances(false));
      };
      return (
        <>
          <div className="count-control">
            <GlassOrb
              size="sm"
              aria-label={`Decrease ${control.label}`}
              disabled={disabled || changingInstances || value <= control.widget.min}
              onClick={() => change(-1)}
            >
              <Icon name="minus" />
            </GlassOrb>
            <output>{value}</output>
            <GlassOrb
              size="sm"
              aria-label={`Increase ${control.label}`}
              disabled={disabled || changingInstances || value >= control.widget.max}
              onClick={() => change(1)}
            >
              <Icon name="plus" />
            </GlassOrb>
          </div>
          {instanceError ? <small role="alert">{instanceError}</small> : null}
        </>
      );
    }
    case 'choice':
      if (control.widget.options.length <= 4) {
        return (
          <GlassSegmented
            label={control.label}
            value={typeof context.value === 'string' ? context.value : ''}
            options={control.widget.options}
            disabled={disabled}
            onValueChange={set}
          />
        );
      }
      return (
        <GlassSelect
          aria-label={control.label}
          value={String(context.value ?? control.default)}
          disabled={disabled}
          onChange={(event) => set(event.currentTarget.value)}
        >
          {control.widget.options.map((option) => (
            <option value={option.value} key={option.value}>
              {option.label}
            </option>
          ))}
        </GlassSelect>
      );
    case 'color':
      return (
        <input
          aria-label={control.label}
          type="color"
          disabled={disabled}
          value={typeof context.value === 'string' ? context.value : String(control.default)}
          onChange={(event) => set(event.currentTarget.value)}
        />
      );
    case 'text':
      return (
        <GlassInput
          aria-label={control.label}
          type="text"
          disabled={disabled}
          maxLength={control.widget.maxLength}
          value={typeof context.value === 'string' ? context.value : String(control.default)}
          onChange={(event) => set(event.currentTarget.value)}
        />
      );
    default:
      return null;
  }
}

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
  if (entity.props.tag === tag) return true;
  return Array.isArray(entity.props.tags) && entity.props.tags.includes(tag);
}

function numberValue(value: unknown, fallback: unknown, minimum: number): number {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof fallback === 'number' && Number.isFinite(fallback)) return fallback;
  return minimum;
}
