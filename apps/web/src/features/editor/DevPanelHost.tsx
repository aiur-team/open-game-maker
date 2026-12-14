import { useEffect, useRef, useState, type ComponentProps } from 'react';
import type { ControlDecl, DesignDoc, EditorCommand, GameManifest } from '@ogm/contracts/browser';
import { Icon } from '../../components/Icon';
import { GlassOrb } from '../../components/glass';
import {
  GlassDevAction,
  GlassDevControlGroup,
  GlassEditorPick,
  GlassEditorPicks,
} from '../../components/glass/GlassDevPanel';
import { FocusZone } from '../../lib/input';
import { DevPanel } from './DevPanel';
import { ArenaPanel, useArenaButtonFocus, type ArenaControls } from './arena';
import { DevPanelControls } from './DevPanelControls';
import { EDITOR_FOCUS_ZONES } from './focus';
import { SplitCompare } from './SplitCompare';
import { usePanelNavigation } from './panel-navigation';
import { controlContext, type ControlContext } from './Inspector';
import type { InstanceCountChange } from './instanceCount';
import type { PlacementResult } from '@ogm/contracts/browser';

type Panel = NonNullable<GameManifest['editorPanels']>[number];
export type PanelChange = {
  context: ControlContext;
  resets: EditorCommand[];
  baseValues: Record<string, unknown>;
  effectiveBaseValues?: Record<string, unknown>;
  structural?: { controlId: string; prefab: string; entityIds: string[] };
  values: { targets: 'global' | string[]; value: unknown }[];
};
type Props = {
  panels: readonly Panel[];
  controls: readonly ControlDecl[];
  doc: DesignDoc;
  shipped: DesignDoc;
  propertyBaseline?: DesignDoc;
  overrideKeys?: string[];
  selectedIds: readonly string[];
  readOnly: boolean;
  saving?: boolean;
  saveDisabled?: boolean;
  agentEditDisabledReason?: string;
  error?: string;
  onCommand(command: EditorCommand): void;
  onInstanceCount?(change: InstanceCountChange): Promise<PlacementResult>;
  onAction(id: string): void;
  arena?: ArenaControls;
  onRevert(changes: readonly PanelChange[]): void;
  onSave(changes: readonly PanelChange[]): void;
  panelState?: Readonly<Record<string, { visible: boolean; values?: Record<string, unknown> }>>;
  /** A still of the running game, for the saved side of the before/after split. */
  captureLook?(): Promise<string | undefined>;
  /** The element the running game fills; the split covers it. */
  compareRoot?: HTMLElement | null;
};
/**
 * The game's report frames are sampled at most every 5 s, so a still is taken only after the panel has had no
 * unsaved changes for longer than that; otherwise it could still show the values just reverted.
 */
export const SAVED_LOOK_SETTLE_MS = 6_000;
const labels: Record<Panel['id'], string> = {
  map: 'Map',
  arena: 'Arena',
  visuals: 'Visuals',
  characters: 'Characters',
  tuning: 'Tuning',
  audio: 'Audio',
};
const order: Panel['id'][] = ['map', 'arena', 'visuals', 'characters', 'tuning', 'audio'];

function ArenaPick({ focusable, ...props }: ComponentProps<typeof GlassEditorPick> & { focusable: boolean }) {
  const focus = useArenaButtonFocus(focusable, true);
  return <GlassEditorPick {...props} {...focus} />;
}

export function DevPanelHost({
  panels,
  controls,
  doc,
  shipped,
  propertyBaseline = shipped,
  overrideKeys = [],
  selectedIds,
  readOnly,
  saving = false,
  saveDisabled = false,
  agentEditDisabledReason,
  error,
  onCommand,
  onInstanceCount,
  onAction,
  arena,
  onRevert,
  onSave,
  panelState = {},
  captureLook,
  compareRoot,
}: Props) {
  const navigation = usePanelNavigation();
  const arenaRef = useRef(arena);
  arenaRef.current = arena;
  useEffect(() => () => arenaRef.current?.close(), []);
  const available = order.flatMap((id) => {
    const panel = panels.find((candidate) => candidate.id === id);
    return panel && panelState[panel.id]?.visible !== false ? [panel] : [];
  });
  const [selected, setSelected] = useState<Panel['id']>();
  const [railOpen, setRailOpen] = useState(true);
  useEffect(() => {
    if (selected && !available.some((candidate) => candidate.id === selected)) {
      if (selected === 'arena') arena?.close(readOnly);
      setSelected(undefined);
    }
    if (readOnly && !arena?.recoveryRequired) arena?.close(true);
  }, [available, selected, readOnly, arena]);
  const panel = available.find((candidate) => candidate.id === selected);
  const selectedEntity = selectedIds.map((id) => doc.entities[id]).find((entity) => entity !== undefined);
  const lastEntity = useRef(selectedEntity);
  useEffect(() => {
    if (selectedEntity) lastEntity.current = selectedEntity;
  }, [selectedEntity]);
  const eligible = controls.filter(
    (control) =>
      panel?.controls.includes(control.id) &&
      ['slider', 'toggle', 'choice', 'color', 'count', 'text'].includes(control.widget.kind),
  );
  const liveValues = panel ? panelState[panel.id]?.values : undefined;
  const entities = Object.values(doc.entities);
  const shippedEntities = Object.values(shipped.entities);
  const active: PanelChange[] = [];
  const changes: PanelChange[] = [];
  for (const control of eligible) {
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
        lastEntity.current &&
        selectedIds.includes(lastEntity.current.id) &&
        (!prefab || lastEntity.current.prefab === prefab)
          ? lastEntity.current
          : fallback),
    );
    if (selectedContext) {
      const value = liveValues?.[control.id];
      active.push({
        ...makePanelChange(control, selectedContext, doc, shipped, propertyBaseline),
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
        if (context) changes.push(makePanelChange(control, context, doc, shipped, propertyBaseline));
      }
    } else if (control.scope === 'global') {
      if (selectedContext) changes.push(makePanelChange(control, selectedContext, doc, shipped, propertyBaseline));
    } else if (control.scope === 'instance') {
      for (const entity of entities) {
        const context = controlContext(control, doc, entity);
        if (context) changes.push(makePanelChange(control, context, doc, shipped, propertyBaseline));
      }
    } else if (control.scope === 'prefab') {
      const seen = new Set<string>();
      for (const entity of entities) {
        if (seen.has(entity.prefab)) continue;
        seen.add(entity.prefab);
        const context = controlContext(control, doc, entity);
        if (context) changes.push(makePanelChange(control, context, doc, shipped, propertyBaseline));
      }
    } else if (entities[0]) {
      const context = controlContext(control, doc, entities[0]);
      if (context) changes.push(makePanelChange(control, context, doc, shipped, propertyBaseline));
    }
  }
  const changed = changes.filter((change) => isPanelChange(change, overrideKeys));
  const unsaved = changed.length > 0;
  const unsavedRef = useRef(unsaved);
  unsavedRef.current = unsaved;
  const [savedLook, setSavedLook] = useState<string>();
  const [split, setSplit] = useState(false);
  const panelId = panel?.id;
  const wasUnsaved = useRef(unsaved);
  useEffect(() => {
    // After a save or revert the old still no longer shows the saved values; take a new one before offering Split.
    if (wasUnsaved.current && !unsaved) setSavedLook(undefined);
    wasUnsaved.current = unsaved;
  }, [unsaved]);
  useEffect(() => {
    if (!panelId || unsaved || !captureLook) return;
    let current = true;
    const timer = setTimeout(() => {
      captureLook().then(
        (image) => {
          if (current && image && !unsavedRef.current) setSavedLook(image);
        },
        () => undefined,
      );
    }, SAVED_LOOK_SETTLE_MS);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [captureLook, panelId, unsaved]);
  useEffect(() => {
    if (!unsaved || !panelId) setSplit(false);
  }, [panelId, unsaved]);
  const selectedChanged = active.filter((change) => isPanelChange(change, overrideKeys));
  const actionGroups = new Map<string, NonNullable<Panel['actions']>>();
  const seenActions = new Set<string>();
  for (const action of panel?.actions ?? []) {
    if (seenActions.has(action.id)) continue;
    seenActions.add(action.id);
    const group = action.group || 'Actions';
    actionGroups.set(group, [...(actionGroups.get(group) ?? []), action]);
  }
  if (available.length === 0) return null;
  const content = (
    <>
      <GlassEditorPicks className="dev-panel-picks">
        <GlassOrb
          aria-label={railOpen ? 'Minimize editor panels' : 'Show editor panels'}
          aria-expanded={railOpen}
          onClick={() => {
            setRailOpen(!railOpen);
            if (railOpen) {
              arena?.close();
              setSelected(undefined);
              navigation.closeMap();
              navigation.closeChat();
            }
          }}
        >
          <Icon name={railOpen ? 'caretLeft' : 'caretRight'} />
        </GlassOrb>
        {railOpen &&
          available.map((item) => {
            const pick = {
              id: item.id,
              selected: item.id === panel?.id,
              onClick: () => {
                if (item.id !== 'arena' || selected === 'arena') arena?.close();
                navigation.closeChat();
                if (item.id === 'map') {
                  setSelected(undefined);
                  navigation.map();
                } else {
                  navigation.closeMap();
                  setSelected(item.id === selected ? undefined : item.id);
                }
              },
            };
            return item.id === 'arena' && item.arena && arena ? (
              <ArenaPick key={item.id} {...pick} focusable={!arena.focusSuspended} />
            ) : (
              <GlassEditorPick key={item.id} {...pick} />
            );
          })}
        {railOpen && (
          <GlassEditorPick
            id="chat"
            disabled={Boolean(agentEditDisabledReason)}
            title={agentEditDisabledReason}
            onClick={() => {
              arena?.close();
              setSelected(undefined);
              navigation.closeMap();
              navigation.chat();
            }}
          />
        )}
      </GlassEditorPicks>
      {panel ? (
        <DevPanel
          key={panel.id}
          title={labels[panel.id]}
          changed={changed.length}
          saving={readOnly || saving}
          saveDisabled={saveDisabled}
          saveDisabledReason={agentEditDisabledReason}
          error={error}
          onCollapse={panel.id === 'arena' && panel.arena ? arena?.close : undefined}
          onRevert={() => onRevert(changed)}
          onSave={() => onSave(changed)}
          compare={savedLook && compareRoot ? { on: split, onChange: setSplit } : undefined}
        >
          {(expanded) => (
            <>
              <fieldset className="dev-panel-fields" disabled={readOnly || saving}>
                <DevPanelControls
                  contexts={active.map(({ context }) => context)}
                  changedIds={new Set(selectedChanged.map(({ context }) => context.control.id))}
                  onReset={(id) => onRevert(selectedChanged.filter(({ context }) => context.control.id === id))}
                  onCommand={onCommand}
                  onInstanceCount={onInstanceCount}
                />
              </fieldset>
              {panel.id === 'arena' && panel.arena && arena ? (
                <ArenaPanel
                  enemies={panel.arena.enemies}
                  arena={arena}
                  disabled={!expanded || readOnly || Boolean(arena.focusSuspended)}
                />
              ) : null}
              {[...actionGroups].map(([group, actions]) => (
                <GlassDevControlGroup label={group} key={group}>
                  <div className="dev-panel-action-row">
                    {actions.map((action) => (
                      <GlassDevAction key={action.id} disabled={readOnly} onClick={() => onAction(action.id)}>
                        {action.label}
                      </GlassDevAction>
                    ))}
                  </div>
                </GlassDevControlGroup>
              ))}
            </>
          )}
        </DevPanel>
      ) : null}
      {panel && split && unsaved && savedLook && compareRoot ? (
        <SplitCompare before={savedLook} root={compareRoot} />
      ) : null}
    </>
  );
  return arena && panels.some((candidate) => candidate.id === 'arena' && candidate.arena) ? (
    <FocusZone id={EDITOR_FOCUS_ZONES.arena} className="dev-panel-host" focusable={!arena.focusSuspended}>
      {content}
    </FocusZone>
  ) : (
    <div className="dev-panel-host">{content}</div>
  );
}

function makePanelChange(
  control: ControlDecl,
  context: ControlContext,
  doc: DesignDoc,
  shipped: DesignDoc,
  propertyBaseline: DesignDoc,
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
    effectiveBaseValues[`${control.id}@${id}`] = baselineContext?.value ?? control.default;
    return { op: 'reset', control: control.id, targets: id === 'global' ? 'global' : [id] };
  });
  return { context, values, resets, baseValues, effectiveBaseValues };
}

function isPanelChange(
  { context, values, baseValues, effectiveBaseValues, structural }: PanelChange,
  overrideKeys: string[],
): boolean {
  if (structural) return structural.entityIds.length > 0;
  if (context.control.widget.kind === 'count' && context.control.widget.semantics === 'instances') return false;
  return values.some((value) => {
    const key = `${context.control.id}@${value.targets === 'global' ? 'global' : value.targets[0]}`;
    if (overrideKeys.includes(key)) return true;
    const base = effectiveBaseValues?.[key] ?? baseValues[key];
    return JSON.stringify(value.value) !== JSON.stringify(base === undefined ? context.control.default : base);
  });
}
