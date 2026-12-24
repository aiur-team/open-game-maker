import { useCallback, useEffect, useLayoutEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';

import { type EditorCommand, type DesignDoc, type GameManifest, type PlacementResult } from '@ogm/contracts/browser';

import { GlassButton, type AssetBrowserItem } from '../../components/glass';
import type { EditorSessionState } from './session';
import { DevPanelHost } from './DevPanelHost';
import { manifestControls } from './manifest-controls';
import type { PanelChange } from './panel-changes';
import { uiLibraryGallery, type EditorGame } from './UiLibraryPanel';
import type { ArenaControls } from './arena';
import { HintStrip } from './HintStrip';
import { Inspector, controlContext, type ControlContext } from './Inspector';
import { useCloseWhenAssetSlotUnavailable } from './EditorAssetOverlay';
import type { InstanceCountChange } from './instanceCount';
import { Palette } from './Palette';
import { Rail } from './Rail';
import { loadSnapPrefs, saveSnapPrefs, type SnapPrefs } from './SnapPrefs';
import { GridSettings } from './shell/GridSettings';
import { SlotBrowser } from './SlotBrowser';
import { TopHistory } from './Tools';
import { createIntent, sceneryLightIntent } from './transactions';
import './editor.css';

export type EditorChromeProps = {
  gameId: string;
  game?: EditorGame;
  manifest: GameManifest;
  session: EditorSessionState;
  agentEditDisabledReason?: string;
  designRequestDisabledReason?: string;
  placementDisabledReason?: string;
  sceneryAssets?: readonly { id: string; sha256: string; url: string }[];
  buildPinnedAssets?: boolean;
  defaults?: DesignDoc;
  propertyDefaults?: DesignDoc;
  baselineReady?: boolean;
  overrideKeys?: string[];
  baselineError?: string;
  onPanelAction?(id: string): void;
  arena?: ArenaControls;
  onPanelRevert?(changes: readonly PanelChange[]): void;
  onPanelSave?(changes: readonly PanelChange[]): void;
  panelState?: Readonly<Record<string, { visible: boolean; values?: Record<string, unknown> }>>;
  captureLook?(): Promise<string | undefined>;
  compareRoot?: HTMLElement | null;
  onCommand(command: EditorCommand): void;
  onTool(tool: string): void;
  onUndo(): void;
  onRedo(): void;
  onDelete(entityId: string): void;
  onDuplicate(entityId: string): void;
  onInstanceCount(change: InstanceCountChange): Promise<PlacementResult>;
  onSelection?(ids: string[]): void;
  onCanvasChange?(value: { prefab?: string; snap: SnapPrefs }): void;
  onAttachAssets?(assets: readonly AssetBrowserItem[]): void;
  onRequestLight?(preset: 'warm-forest' | 'night' | 'cave'): void;
  editorSearch?: string;
  suspendEditorPortals?: boolean;
};

const noop = () => undefined;

export function EditorChrome({
  gameId,
  game,
  manifest,
  session,
  agentEditDisabledReason,
  designRequestDisabledReason,
  placementDisabledReason,
  sceneryAssets,
  buildPinnedAssets,
  onCommand,
  defaults,
  propertyDefaults,
  baselineReady = true,
  overrideKeys,
  baselineError,
  onPanelAction,
  arena,
  onPanelRevert,
  onPanelSave,
  panelState,
  captureLook,
  compareRoot,
  onTool,
  onUndo,
  onRedo,
  onDelete,
  onDuplicate,
  onInstanceCount,
  onSelection,
  onCanvasChange,
  onRequestLight,
  suspendEditorPortals = false,
}: EditorChromeProps) {
  const [category, setCategory] = useState(
    () =>
      manifest.palette.categories.find((candidate) =>
        manifest.palette.items.some((item) => item.category === candidate.id),
      )?.id ?? '',
  );
  const [pickedPrefab, setPickedPrefab] = useState<string>();
  const [snap, setSnap] = useState<SnapPrefs>(() => loadSnapPrefs(gameId, manifest.grid?.size ?? 1));
  const [assetSlot, setAssetSlot] = useState<{
    context: ControlContext;
    entityId?: string;
    opener?: HTMLButtonElement;
  }>();
  const closeAssetSlot = useCallback(() => setAssetSlot(undefined), []);
  useCloseWhenAssetSlotUnavailable(suspendEditorPortals ? undefined : assetSlot?.opener, closeAssetSlot);
  const allControls = useMemo(() => manifestControls(manifest), [manifest]);
  const controls = useMemo(
    () =>
      allControls.filter(
        (control) => !['scenery.lighting', 'scenery.terrain', 'scenery.backdrop'].includes(control.id),
      ),
    [allControls],
  );
  const assetEntity =
    assetSlot?.entityId && Object.hasOwn(session.doc.entities, assetSlot.entityId)
      ? session.doc.entities[assetSlot.entityId]
      : undefined;
  useEffect(() => {
    if (session.readOnly) closeAssetSlot();
  }, [session.readOnly, closeAssetSlot]);
  const liveAssetContext = assetSlot && controlContext(assetSlot.context.control, session.doc, assetEntity);
  const palette = useMemo(() => {
    if (!session.doc.globals['scenery.backdrop'] || !sceneryAssets) return manifest.palette;
    const images = sceneryAssets.filter((asset) => /\.(png|jpe?g|webp)(?:\?|$)/i.test(asset.url));
    const categories = [...manifest.palette.categories];
    if (!categories.some((candidate) => candidate.id === 'backdrops'))
      categories.push({ id: 'backdrops', label: 'Backdrops', kind: 'items' });
    const items = [...manifest.palette.items];
    for (const asset of images) {
      const prefab = `scenery-backdrop:${asset.id}`;
      if (!items.some((item) => item.prefab === prefab))
        items.push({
          prefab,
          label: asset.id.split('/').at(-1) ?? asset.id,
          category: 'backdrops',
          thumbnail: asset.url,
        });
    }
    return { categories, items };
  }, [manifest.palette, sceneryAssets, session.doc.globals]);
  const activeCategory =
    palette.categories.find((candidate) => candidate.id === category) ??
    palette.categories.find((candidate) => palette.items.some((item) => item.category === candidate.id)) ??
    palette.categories[0];
  const picked = palette.items.find((item) => item.prefab === pickedPrefab);
  useLayoutEffect(() => {
    if (pickedPrefab !== undefined && picked === undefined) setPickedPrefab(undefined);
  }, [picked, pickedPrefab]);
  // Layout, not passive: the canvas must hold the pick in the same commit the palette shows it, or a quick tap
  // after picking lands as a select and places nothing (issue 297).
  useLayoutEffect(() => onCanvasChange?.({ prefab: picked?.prefab, snap }), [onCanvasChange, picked?.prefab, snap]);
  const updateSnap = (next: SnapPrefs) => {
    setSnap(next);
    saveSnapPrefs(gameId, next);
  };

  const tools = {
    tools: manifest.tools,
    active: session.tool,
    onTool: (tool: string) => {
      if (tool !== 'place') setPickedPrefab(undefined);
      onTool(tool);
    },
  };
  const settings = (
    <>
      <Inspector
        doc={session.doc}
        selectedIds={session.selection}
        controls={controls}
        editDisabledReason={designRequestDisabledReason}
        onCommand={onCommand}
        onPickAsset={
          session.readOnly
            ? undefined
            : (context, opener) =>
                setAssetSlot({
                  context,
                  entityId: session.selection.find((id) => Object.hasOwn(session.doc.entities, id)),
                  opener,
                })
        }
        onDelete={onDelete}
        onDuplicate={onDuplicate}
        onInstanceCount={onInstanceCount}
        onSelect={(ids) => {
          session.setSelection(ids);
          onSelection?.(ids);
        }}
      />
      <GridSettings snap={snap} setSnap={updateSnap} />
    </>
  );
  /* A game without panels of its own still has the bar with its tools and settings. */
  const panels =
    manifest.editorPanels && defaults && onPanelAction && onPanelRevert && onPanelSave
      ? {
          panels: manifest.editorPanels,
          shipped: defaults,
          onAction: onPanelAction,
          onRevert: onPanelRevert,
          onSave: onPanelSave,
          uiLibrary: uiLibraryGallery(game),
        }
      : { panels: [], shipped: session.doc, onAction: noop, onRevert: noop, onSave: noop };
  return (
    <div className="editor-chrome">
      {!suspendEditorPortals && !session.readOnly && assetSlot && liveAssetContext ? (
        <SlotBrowser
          key={JSON.stringify([
            liveAssetContext.control.id,
            liveAssetContext.targets === 'global' ? null : assetSlot.entityId,
          ])}
          slot={liveAssetContext}
          gameId={gameId}
          game={game}
          opener={assetSlot.opener}
          onClose={closeAssetSlot}
          onPick={(_, value) => {
            const { control, targets } = liveAssetContext;
            onCommand({ op: 'set', control: control.id, targets, value });
            closeAssetSlot();
          }}
        />
      ) : null}
      <TopHistory canUndo={session.canUndo} canRedo={session.canRedo} onUndo={onUndo} onRedo={onRedo} />
      {createPortal(
        <div hidden={suspendEditorPortals}>
          <DevPanelHost
            {...panels}
            tools={tools}
            settings={settings}
            panelState={panelState}
            controls={allControls}
            doc={session.doc}
            propertyBaseline={propertyDefaults ?? panels.shipped}
            overrideKeys={overrideKeys}
            selectedIds={session.selection}
            readOnly={session.readOnly}
            saving={
              !baselineReady ||
              session.saved === 'saving' ||
              session.saved === 'retrying' ||
              (!session.ephemeral && session.saved !== 'saved')
            }
            saveDisabled={session.ephemeral}
            agentEditDisabledReason={agentEditDisabledReason}
            error={session.error ?? baselineError}
            onCommand={onCommand}
            onInstanceCount={onInstanceCount}
            arena={arena}
            captureLook={captureLook}
            compareRoot={compareRoot}
          />
        </div>,
        document.body,
      )}
      <Rail
        categories={palette.categories}
        items={palette.items}
        sceneryAssets={sceneryAssets}
        buildPinnedAssets={buildPinnedAssets}
        active={activeCategory?.id ?? ''}
        onChange={setCategory}
      />
      {activeCategory?.kind === 'items' ? (
        <Palette
          palette={palette}
          category={activeCategory.id}
          title={activeCategory.label}
          showTabs={false}
          sceneryAssets={sceneryAssets}
          buildPinnedAssets={buildPinnedAssets}
          onCategory={setCategory}
          pickDisabledReason={(prefab) =>
            prefab.startsWith('scenery-backdrop:') ? designRequestDisabledReason : placementDisabledReason
          }
          onPick={(prefab) => {
            if (prefab.startsWith('scenery-backdrop:')) {
              setPickedPrefab(undefined);
              onTool('select');
              const settings =
                session.doc.globals['scenery.backdrop'] ??
                (session.doc.globals['scenery.settings'] as { backdrop?: unknown } | undefined)?.backdrop;
              if (!settings || typeof settings !== 'object' || Array.isArray(settings)) return;
              void session.submit(
                createIntent(
                  session.doc,
                  [
                    {
                      op: 'set',
                      control: 'scenery.backdrop',
                      targets: 'global',
                      value: {
                        ...settings,
                        assetId: prefab.slice('scenery-backdrop:'.length),
                      },
                    },
                  ],
                  'Changed backdrop',
                ),
              );
              return;
            }
            setPickedPrefab(prefab);
            onTool('place');
          }}
        />
      ) : null}
      {activeCategory?.id === 'light' && manifest.capabilities.includes('scenery') ? (
        <div className="palette-items" aria-label="Light">
          {(
            [
              ['warm-forest', 'Warm forest'],
              ['night', 'Night'],
              ['cave', 'Cave'],
            ] as const
          ).map(([preset, label]) => (
            <GlassButton
              key={preset}
              size="sm"
              disabled={Boolean(designRequestDisabledReason) || (session.readOnly && !onRequestLight)}
              title={designRequestDisabledReason}
              onClick={() =>
                onRequestLight ? onRequestLight(preset) : void session.submit(sceneryLightIntent(session.doc, preset))
              }
            >
              {label}
            </GlassButton>
          ))}
        </div>
      ) : null}
      <HintStrip hint={picked?.hint} />
    </div>
  );
}
