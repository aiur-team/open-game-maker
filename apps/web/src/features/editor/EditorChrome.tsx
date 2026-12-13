import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { createPortal } from 'react-dom';

import {
  controlDeclSchema,
  type ControlDecl,
  type EditorCommand,
  type DesignDoc,
  type GameManifest,
  type PlacementResult,
} from '@ogm/contracts/browser';

import { AssetBrowser } from '../../components/asset-browser/AssetBrowser';
import { CatalogueIcon, GlassButton, GlassOrb, GlassSheet, type AssetBrowserItem } from '../../components/glass';
import type { EditorSessionState } from './session';
import { DevPanelHost, type PanelChange } from './DevPanelHost';
import type { ArenaControls } from './arena';
import { HintStrip } from './HintStrip';
import { Inspector, controlContext, type ControlContext } from './Inspector';
import { EditorAssetPicker } from './EditorAssetPicker';
import { editorAssetCatalogueUrl } from './asset-picker-navigation';
import type { LightingPanelOptions } from './hd2d/Hd2dPanel';
import type { InstanceCountChange } from './instanceCount';
import { Palette } from './Palette';
import { usePanelNavigation } from './panel-navigation';
import { Rail } from './Rail';
import { loadSnapPrefs, saveSnapPrefs, type SnapPrefs } from './SnapPrefs';
import { Tools } from './Tools';
import { createIntent, sceneryLightIntent } from './transactions';
import './editor.css';

type EditorChromeProps = {
  gameId: string;
  gameName?: string;
  gameImage?: string;
  manifest: GameManifest;
  session: EditorSessionState;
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
  captureLook?(fresh?: boolean, signal?: AbortSignal): Promise<string | undefined>;
  compareRoot?: HTMLElement | null;
  lighting?: LightingPanelOptions;
  onCommand(command: EditorCommand): void;
  onTool(tool: string): void;
  canChangeTool?(): boolean;
  onUndo(): void;
  onRedo(): void;
  onDelete(entityId: string): void;
  onDuplicate(entityId: string): void;
  onInstanceCount(change: InstanceCountChange): Promise<PlacementResult>;
  onSelection?(ids: string[]): void;
  assetSelection?: { prefab?: string; onChange(prefab?: string): void };
  onCanvasChange?(value: { prefab?: string; snap: SnapPrefs }): void;
  onAttachAssets?(assets: readonly AssetBrowserItem[]): void;
  onRequestLight?(preset: 'warm-forest' | 'night' | 'cave'): void;
  requestedAssetSlot?: { controlId: string; entityId?: string };
  onAssetSlotRestored?(): void;
  onCatalogueNavigate?(path: string): void;
  editorSearch?: string;
  suspendEditorPortals?: boolean;
};

export function EditorChrome({
  gameId,
  gameName,
  gameImage,
  manifest,
  session,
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
  lighting,
  onTool,
  canChangeTool,
  onUndo,
  onRedo,
  onDelete,
  onDuplicate,
  onInstanceCount,
  onSelection,
  assetSelection,
  onCanvasChange,
  onAttachAssets,
  onRequestLight,
  requestedAssetSlot,
  onAssetSlotRestored,
  onCatalogueNavigate,
  editorSearch,
  suspendEditorPortals = false,
}: EditorChromeProps) {
  const [category, setCategory] = useState(
    () =>
      manifest.palette.categories.find((candidate) =>
        manifest.palette.items.some((item) => item.category === candidate.id),
      )?.id ?? '',
  );
  const [localPrefab, setLocalPrefab] = useState<string>();
  const pickedPrefab = assetSelection ? assetSelection.prefab : localPrefab;
  const setPickedPrefab = assetSelection?.onChange ?? setLocalPrefab;
  const [snap, setSnap] = useState<SnapPrefs>(() => loadSnapPrefs(gameId, manifest.grid?.size ?? 1));
  const [toolsTarget, setToolsTarget] = useState<HTMLElement | null>(null);
  const [assetSlot, setAssetSlot] = useState<{ context: ControlContext; entityId?: string }>();
  const restoredAssetSlot = useRef<string | undefined>(undefined);
  const [addingAssets, setAddingAssets] = useState(false);
  const { openChat, bottomControlsHeight = 0 } = usePanelNavigation();
  const allControls = useMemo(() => manifestControls(manifest), [manifest]);
  const controls = useMemo(
    () =>
      allControls.filter(
        (control) => !['scenery.lighting', 'scenery.terrain', 'scenery.backdrop'].includes(control.id),
      ),
    [allControls],
  );
  useEffect(() => {
    if (!requestedAssetSlot) {
      restoredAssetSlot.current = undefined;
      return;
    }
    const key = JSON.stringify([requestedAssetSlot.controlId, requestedAssetSlot.entityId]);
    if (restoredAssetSlot.current === key) return;
    restoredAssetSlot.current = key;
    const control = controls.find((candidate) => candidate.id === requestedAssetSlot.controlId);
    const entity =
      requestedAssetSlot.entityId && Object.hasOwn(session.doc.entities, requestedAssetSlot.entityId)
        ? session.doc.entities[requestedAssetSlot.entityId]
        : undefined;
    if (!session.readOnly && control?.widget.kind === 'asset') {
      const context = controlContext(control, session.doc, entity);
      if (context) {
        if (entity && control.scope !== 'global') {
          session.setSelection([entity.id]);
          onSelection?.([entity.id]);
        }
        setAssetSlot({ context, entityId: entity?.id });
      }
    }
    onAssetSlotRestored?.();
  }, [requestedAssetSlot, controls, session, onSelection, onAssetSlotRestored]);
  const assetEntity =
    assetSlot?.entityId && Object.hasOwn(session.doc.entities, assetSlot.entityId)
      ? session.doc.entities[assetSlot.entityId]
      : undefined;
  useEffect(() => {
    if (session.readOnly) setAssetSlot(undefined);
  }, [session.readOnly]);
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
  }, [picked, pickedPrefab, setPickedPrefab]);
  useLayoutEffect(() => {
    if (session.tool !== 'place') setPickedPrefab(undefined);
  }, [session.tool, setPickedPrefab]);
  // Layout, not passive: the canvas must hold the pick in the same commit the palette shows it, or a quick tap
  // after picking lands as a select and places nothing (issue 297).
  useLayoutEffect(() => onCanvasChange?.({ prefab: picked?.prefab, snap }), [onCanvasChange, picked?.prefab, snap]);
  useLayoutEffect(() => setToolsTarget(document.getElementById('studio-editor-tools')), []);
  const updateSnap = (next: SnapPrefs) => {
    setSnap(next);
    saveSnapPrefs(gameId, next);
  };

  const tools = (
    <Tools
      tools={manifest.tools.filter((tool) => tool === 'sculpt' || tool === 'path')}
      active={session.tool}
      snap={snap}
      canRedo={session.canRedo}
      onTool={(tool) => {
        if (canChangeTool?.() === false) return;
        if (tool !== 'place') setPickedPrefab(undefined);
        onTool(tool);
      }}
      onSnap={updateSnap}
      onRedo={onRedo}
    />
  );
  const inspector = (
    <Inspector
      doc={session.doc}
      selectedIds={session.selection}
      controls={controls}
      onCommand={onCommand}
      onPickAsset={
        session.readOnly
          ? undefined
          : (context) =>
              setAssetSlot({
                context,
                entityId: session.selection.find((id) => Object.hasOwn(session.doc.entities, id)),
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
  );
  return (
    <div className="editor-chrome">
      {!suspendEditorPortals && !session.readOnly && assetSlot && liveAssetContext
        ? createPortal(
            addingAssets ? (
              <div
                className="editor-asset-browser-overlay"
                onKeyDown={(event) => {
                  if (event.key !== 'Escape' || event.defaultPrevented) return;
                  event.stopPropagation();
                  setAddingAssets(false);
                }}
              >
                <GlassOrb
                  className="editor-asset-browser-back"
                  aria-label="Back to the editor"
                  autoFocus
                  onClick={() => setAddingAssets(false)}
                >
                  <CatalogueIcon name="back" size={18} />
                </GlassOrb>
                <GlassSheet placement="bottom" className="editor-asset-browser" role="region" aria-label="Add assets">
                  <AssetBrowser
                    surface="picks"
                    game={{ id: gameId, name: gameName ?? 'Game', image: gameImage }}
                    use="in-game"
                    onAttach={(items) => {
                      onAttachAssets?.(items);
                      setAddingAssets(false);
                      setAssetSlot(undefined);
                      openChat?.();
                    }}
                  />
                </GlassSheet>
              </div>
            ) : (
              <div className="editor-asset-picker">
                <EditorAssetPicker
                  gameId={gameId}
                  context={liveAssetContext}
                  addDisabled={session.ephemeral || session.saved !== 'saved'}
                  onAdd={() => {
                    if (!onCatalogueNavigate) {
                      setAddingAssets(true);
                      return;
                    }
                    onCatalogueNavigate(
                      editorAssetCatalogueUrl(
                        gameId,
                        liveAssetContext,
                        assetSlot.entityId,
                        editorSearch ?? window.location.search,
                      ),
                    );
                  }}
                  onUndo={() => {
                    onUndo();
                    setAssetSlot(undefined);
                  }}
                  onSwap={(value) => {
                    onCommand({
                      op: 'set',
                      control: liveAssetContext.control.id,
                      targets: liveAssetContext.targets,
                      value,
                    });
                    setAssetSlot(undefined);
                  }}
                />
              </div>
            ),
            document.body,
          )
        : null}
      {(manifest.editorPanels?.length || lighting) && defaults && onPanelAction && onPanelRevert && onPanelSave
        ? createPortal(
            <div
              className="editor-panel-portal"
              hidden={suspendEditorPortals}
              style={{ '--edit-bottom-controls': `${bottomControlsHeight}px` } as CSSProperties}
            >
              <DevPanelHost
                panels={manifest.editorPanels ?? []}
                palette={palette.items}
                lighting={lighting}
                panelState={panelState}
                controls={allControls}
                doc={session.doc}
                shipped={defaults}
                propertyBaseline={propertyDefaults ?? defaults}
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
                error={session.error ?? baselineError}
                onCommand={onCommand}
                onInstanceCount={onInstanceCount}
                onAction={onPanelAction}
                arena={arena}
                onRevert={onPanelRevert}
                onSave={onPanelSave}
                captureLook={captureLook}
                compareRoot={compareRoot}
              />
            </div>,
            document.body,
          )
        : null}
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
          onPick={(prefab) => {
            if (canChangeTool?.() === false) return false;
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
              disabled={session.readOnly && !onRequestLight}
              onClick={() =>
                onRequestLight ? onRequestLight(preset) : void session.submit(sceneryLightIntent(session.doc, preset))
              }
            >
              {label}
            </GlassButton>
          ))}
        </div>
      ) : null}
      <div className="editor-inspector-stack">
        {toolsTarget ? (
          createPortal(
            <div hidden={suspendEditorPortals}>
              {tools}
              {inspector}
            </div>,
            toolsTarget,
          )
        ) : (
          <>
            {tools}
            {inspector}
          </>
        )}
      </div>
      <HintStrip hint={picked?.hint} />
    </div>
  );
}

function manifestControls(manifest: GameManifest): ControlDecl[] {
  const value = (manifest as GameManifest & { controls?: unknown }).controls;
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  return value.flatMap((candidate) => {
    const parsed = controlDeclSchema.safeParse(candidate);
    if (!parsed.success || seen.has(parsed.data.id)) return [];
    seen.add(parsed.data.id);
    return [parsed.data];
  });
}
