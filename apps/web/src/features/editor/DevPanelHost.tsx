import { useEffect, useRef, useState, type ComponentProps, type ReactNode } from 'react';
import type { ControlDecl, DesignDoc, EditorCommand, GameManifest, PlacementResult } from '@ogm/contracts/browser';
import { GlassDevAction, GlassDevControlGroup, GlassDevPanel, pickLabels } from '../../components/glass/GlassDevPanel';
import { FocusZone } from '../../lib/input';
import { DevPanel, groupActions } from './DevPanel';
import type { ArenaControls } from './arena';
import { ArenaPanel } from './ArenaPanel';
import { DevPanelControls } from './DevPanelControls';
import { DevPanelNav, type DevPanelPick } from './DevPanelNav';
import { EDITOR_FOCUS_ZONES } from './focus';
import { SplitCompare } from './SplitCompare';
import { UiLibraryPanel, withUiPick, type UiLibraryGallery } from './UiLibraryPanel';
import { panelChanges, type PanelChange } from './panel-changes';
import type { InstanceCountChange } from './instanceCount';

type Panel = NonNullable<GameManifest['editorPanels']>[number];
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
  uiLibrary?: UiLibraryGallery;
  tools?: ComponentProps<typeof DevPanelNav>['tools'];
  /** The settings of the game and of what is selected; a gear under the tools opens them as a panel. */
  settings?: ReactNode;
};
/**
 * The game's report frames are sampled at most every 5 s, so a still is taken only after the panel has had no
 * unsaved changes for longer than that; otherwise it could still show the values just reverted.
 */
export const SAVED_LOOK_SETTLE_MS = 6_000;
const order: Panel['id'][] = ['map', 'arena', 'visuals', 'characters', 'tuning', 'audio'];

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
  uiLibrary,
  tools,
  settings,
}: Props) {
  const arenaRef = useRef(arena);
  arenaRef.current = arena;
  useEffect(() => () => arenaRef.current?.close(), []);
  const available = order.flatMap((id) => {
    const panel = panels.find((candidate) => candidate.id === id);
    return panel && panelState[panel.id]?.visible !== false ? [panel] : [];
  });
  const picks = withUiPick(available, uiLibrary);
  const [selected, setSelected] = useState<DevPanelPick>();
  useEffect(() => {
    if (selected && selected !== 'settings' && !picks.some((candidate) => candidate.id === selected)) {
      if (selected === 'arena') arena?.close(readOnly);
      setSelected(undefined);
    }
    if (readOnly && !arena?.recoveryRequired) arena?.close(true);
  }, [picks, selected, readOnly, arena]);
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
  const { active, changed, activeChanged } = panelChanges({
    controls: eligible,
    doc,
    shipped,
    propertyBaseline,
    overrideKeys,
    selectedIds,
    selectedEntity,
    lastEntity: lastEntity.current,
    liveValues,
  });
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
  const actionGroups = groupActions(panel?.actions ?? []);
  if (picks.length === 0 && !settings) return null;
  const content = (
    <>
      <DevPanelNav
        picks={picks}
        selected={selected}
        onSelect={setSelected}
        arena={arena}
        chatDisabledReason={agentEditDisabledReason}
        tools={tools}
        settings={settings !== undefined}
      />
      {selected === 'settings' ? (
        <GlassDevPanel
          title={pickLabels.settings}
          changed={0}
          className="dev-panel is-settings"
          onCollapse={() => setSelected(undefined)}
        >
          {settings}
        </GlassDevPanel>
      ) : null}
      {panel ? (
        <DevPanel
          key={panel.id}
          title={pickLabels[panel.id]}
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
                  changedIds={new Set(activeChanged.map(({ context }) => context.control.id))}
                  onReset={(id) => onRevert(activeChanged.filter(({ context }) => context.control.id === id))}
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
      {selected === 'ui' && uiLibrary ? (
        <UiLibraryPanel gallery={uiLibrary} onClose={() => setSelected(undefined)} />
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
