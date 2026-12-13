import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import type { EditorLibrary, SceneDoc } from '@ogm/contracts/browser';

import { Icon } from '../../../components/Icon';
import { GlassButton, GlassDevPanel, GlassMenuItem, GlassOrb, GlassPane } from '../../../components/glass';
import { ApiError } from '../../../lib/api/client';
import { pushToast } from '../../../lib/notify/slice';
import { getEditorScene, saveEditorScene, type EditorScene } from '../api';
import { editorSfx } from '../sfx';
import {
  cellKey,
  duplicate,
  erase,
  historyOf,
  move,
  paint,
  record,
  redo,
  rotate,
  tileAt,
  undo,
  type Cell,
  type History,
  type TileRef,
} from './edit';
import { MapCanvas, type MapPointer, type PressResult } from './MapCanvas';
import { MapPicks } from './MapPicks';
import { MapSaveDialog } from './MapSaveDialog';
import { layerName, mapAssetLibrary, spriteThumbnail } from './map-palette';
import { packFor, type Sprites } from './pack';
import { canonicalMapTileContent, rebaseMapDraft, rebaseMapHistory } from './rebase';
import { rebaseSceneEdit, SceneAutosave } from './scene-autosave';
import './map-editor.css';

type Tool = 'select' | 'paint' | 'erase';
type Draft = { rev: number; name?: string; saved: SceneDoc; history: History; sprites: Sprites; liveChanged?: boolean };
const allowWrite = () => true;

/**
 * Unsaved work per scene, kept while the page lives: Play leaves edit mode and unmounts the editor, and coming back
 * must find the edits where they were (edit → play → edit, as in the Goblin Cellar proof of concept).
 */
const drafts = new Map<string, Draft>();
const draftListeners = new Map<string, Set<() => void>>();
const pendingSaves = new Map<string, EditorScene | undefined>();
const autosaves = new Map<string, { queue: SceneAutosave<SceneDoc>; canWrite(): boolean }>();

function notifyDraftListeners(key: string) {
  for (const listener of draftListeners.get(key) ?? []) listener();
}

function autosaveFor(key: string, gameId: string, scene: string, canWrite: () => boolean): SceneAutosave<SceneDoc> {
  let entry = autosaves.get(key);
  if (!entry) {
    const queue = new SceneAutosave({
      read: () => {
        const draft = drafts.get(key);
        return draft && { rev: draft.rev, doc: draft.history.present, saved: draft.saved };
      },
      canWrite: () => entry!.canWrite(),
      write: (baseRev, doc, signal) => saveEditorScene(gameId, scene, { baseRev, doc, label: 'Map maker' }, signal),
      mayHaveSaved: (error) => !(error instanceof ApiError) || error.status === 408 || error.status >= 500,
      saved: (sent, result) => {
        const latest = drafts.get(key);
        if (!latest || latest.rev > result.rev) return;
        drafts.set(key, {
          ...latest,
          rev: result.rev,
          saved: result.doc,
          history: {
            past: latest.history.past.map((entry) => rebaseSceneEdit(sent, entry, result.doc)),
            present: rebaseSceneEdit(sent, latest.history.present, result.doc),
            future: latest.history.future.map((entry) => rebaseSceneEdit(sent, entry, result.doc)),
          },
        });
        notifyDraftListeners(key);
      },
      failed: () => {
        if (entry!.canWrite()) pushToast('Not saved');
      },
    });
    entry = { queue, canWrite };
    autosaves.set(key, entry);
  }
  entry.canWrite = canWrite;
  return entry.queue;
}

type MapEditorProps = {
  gameId: string;
  scene: string;
  catalogue?: EditorLibrary;
  suspendDialogs?: boolean;
  /** Whether a scene document opened, so the page can keep the game's own overlays out of the way. */
  onOpen?(open: boolean): void;
  onSaved?(scene: string, openScene: boolean): void;
  onScenes?(): void;
  onLiveScene?(doc: SceneDoc): void;
  sessionKey?: string;
  canWrite?(): boolean;
  /** Return the saved edit, null for an unchanged scene, or undefined when saving failed. */
  registerFlush?(flush: (() => Promise<SceneDoc | null | undefined>) | undefined): void;
};

/** The map maker (#1209): the editable scene and its placement tools, with the EditorPicks sheet. */
export function MapEditor(props: MapEditorProps) {
  const key = JSON.stringify([props.sessionKey ?? '', props.gameId, props.scene]);
  return <MapEditorScene key={key} {...props} draftKey={key} />;
}

function MapEditorScene({
  gameId,
  scene,
  catalogue,
  suspendDialogs,
  onOpen,
  onSaved,
  onScenes,
  onLiveScene,
  canWrite = allowWrite,
  registerFlush,
  draftKey: key,
}: MapEditorProps & { draftKey: string }) {
  const subscribe = useCallback(
    (listener: () => void) => {
      const listeners = draftListeners.get(key) ?? new Set<() => void>();
      listeners.add(listener);
      draftListeners.set(key, listeners);
      return () => {
        listeners.delete(listener);
        if (!listeners.size) draftListeners.delete(key);
      };
    },
    [key],
  );
  const draft = useSyncExternalStore(subscribe, () => drafts.get(key));
  const saving = useSyncExternalStore(subscribe, () => pendingSaves.has(key));
  const [failed, setFailed] = useState(false);
  const setDraft = (next: Draft) => {
    const previous = drafts.get(key);
    const shouldAutosave =
      onLiveScene &&
      previous &&
      next.history.present !== previous.history.present &&
      next.history.present !== next.saved;
    drafts.set(key, shouldAutosave || previous?.liveChanged ? { ...next, liveChanged: true } : next);
    notifyDraftListeners(key);
    if (shouldAutosave) void autosaveFor(key, gameId, scene, canWrite).flush();
  };
  const liveDocument = draft?.history.present;
  const sceneAvailable = !!liveDocument && !failed && liveDocument.scene === scene;

  useEffect(() => {
    if (!onLiveScene || !sceneAvailable) return;
    const current = drafts.get(key);
    if (!current) return;
    const dirty = current.history.present !== current.saved;
    if (dirty && !current.liveChanged) drafts.set(key, { ...current, liveChanged: true });
    if (dirty || current.liveChanged) onLiveScene(current.history.present);
  }, [key, liveDocument, onLiveScene, sceneAvailable]);

  useEffect(() => {
    if (onLiveScene && draft && draft.history.present !== draft.saved) {
      void autosaveFor(key, gameId, scene, canWrite).flush();
    }
  }, [canWrite, draft, gameId, key, onLiveScene, scene]);

  useEffect(() => {
    if (!registerFlush || !onLiveScene || !sceneAvailable) return;
    registerFlush(async () => {
      const before = drafts.get(key);
      if (!before) return undefined;
      if (!before.liveChanged && before.history.present === before.saved) return null;
      if (!(await autosaveFor(key, gameId, scene, canWrite).flush())) return undefined;
      const current = drafts.get(key);
      if (!canWrite() || !current || current.history.present !== current.saved) return undefined;
      drafts.set(key, { ...current, liveChanged: false });
      return current.saved;
    });
    return () => registerFlush(undefined);
  }, [canWrite, gameId, key, onLiveScene, registerFlush, scene, sceneAvailable]);

  useEffect(() => {
    let current = true;
    const kept = drafts.get(key);
    void getEditorScene(gameId, scene)
      .then((opened: EditorScene) => {
        if (!current) return;
        const held = drafts.get(key);
        if (held && pendingSaves.has(key) && opened.rev > Math.max(held.rev, pendingSaves.get(key)?.rev ?? 0)) {
          pendingSaves.set(key, opened);
        }
        // An Undo can match the saved draft while an earlier write still needs confirmation.
        if (
          held &&
          (pendingSaves.has(key) ||
            held.rev >= opened.rev ||
            autosaves.get(key)?.queue.hasPendingWrite ||
            (onLiveScene && held.history.present !== held.saved))
        ) {
          setDraft({ ...held, name: opened.name ?? held.name, sprites: opened.sprites });
          return;
        }
        setDraft({
          rev: opened.rev,
          name: opened.name,
          saved: opened.doc,
          history: held ? rebaseMapHistory(held.history, held.saved, opened.doc) : historyOf(opened.doc),
          sprites: opened.sprites,
        });
      })
      .catch(() => current && !kept && setFailed(true));
    return () => {
      current = false;
    };
    /* reopen only when the scene changes */
  }, [key]);

  const pack = useMemo(() => (draft ? packFor(draft.saved, draft.sprites) : undefined), [draft?.saved, draft?.sprites]);
  const open = pack !== undefined && !failed;
  useEffect(() => {
    onOpen?.(open);
    return () => onOpen?.(false);
  }, [open, onOpen]);

  /* A scenario chip names no scene document: nothing opens, and the game stays in view. */
  if (!draft || !pack || failed) return null;
  return (
    <MapEditorReady
      draftKey={key}
      live={!!onLiveScene}
      {...{ gameId, scene, draft, pack, setDraft, saving, catalogue, suspendDialogs, onSaved, onScenes, canWrite }}
    />
  );
}

function MapEditorReady({
  draftKey,
  live,
  canWrite,
  gameId,
  scene,
  draft,
  pack,
  setDraft,
  saving,
  catalogue,
  suspendDialogs,
  onSaved,
  onScenes,
}: {
  draftKey: string;
  live: boolean;
  canWrite(): boolean;
  gameId: string;
  scene: string;
  draft: Draft;
  pack: NonNullable<ReturnType<typeof packFor>>;
  setDraft(next: Draft): void;
  saving: boolean;
  catalogue?: EditorLibrary;
  suspendDialogs?: boolean;
  onSaved?(scene: string, openScene: boolean): void;
  onScenes?(): void;
}) {
  const doc = draft.history.present;
  const rebaseDraft = live ? rebaseSceneEdit<SceneDoc> : rebaseMapDraft;
  const [tool, setTool] = useState<Tool>('select');
  const [armed, setArmed] = useState<string>();
  const [selected, setSelected] = useState<TileRef>();
  const [hidden, setHidden] = useState<ReadonlySet<string>>(new Set());
  const [layersOpen, setLayersOpen] = useState(false);
  const [hover, setHover] = useState<Cell>();
  const [saveOpen, setSaveOpen] = useState(false);
  useEffect(() => {
    if (suspendDialogs) setSaveOpen(false);
  }, [suspendDialogs]);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  /** A stroke or drag in progress: the document it started from, and where a dragged piece would land. */
  const stroke = useRef<{ start: SceneDoc; doc: SceneDoc; last?: string; dragging?: TileRef; to?: Cell }>(undefined);
  const [dragTo, setDragTo] = useState<Cell>();
  const [strokeDoc, setStrokeDoc] = useState<SceneDoc>();
  const tray = useRef<HTMLDivElement>(null);
  const [trayInset, setTrayInset] = useState({ bottom: 0, right: 0 });

  useLayoutEffect(() => {
    const current = stroke.current;
    if (!current || current.dragging || current.start === doc) return;
    current.doc = rebaseDraft(current.start, current.doc, doc);
    current.start = doc;
    setStrokeDoc(current.doc);
  }, [doc, rebaseDraft]);

  useEffect(() => {
    const element = tray.current;
    if (!element) return;
    if (typeof ResizeObserver === 'undefined') return;
    const measure = () => {
      const surface = element.parentElement;
      if (!surface) return;
      const beside = getComputedStyle(element).getPropertyValue('--ogm-dev-panel-layout').trim() === 'side';
      const bottom = beside ? 0 : element.offsetHeight;
      const right = beside ? surface.offsetWidth - element.offsetLeft : 0;
      setTrayInset((current) => (current.bottom === bottom && current.right === right ? current : { bottom, right }));
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    if (element.parentElement) observer.observe(element.parentElement);
    const workspace = element.closest('.edit-workspace');
    const workspaceObserver = workspace ? new MutationObserver(measure) : undefined;
    if (workspace) workspaceObserver?.observe(workspace, { childList: true });
    // A breakpoint or safe area can move the drawer without changing either observed box's size.
    window.addEventListener('resize', measure);
    return () => {
      observer.disconnect();
      workspaceObserver?.disconnect();
      window.removeEventListener('resize', measure);
    };
  }, []);

  const library = useMemo(() => mapAssetLibrary(draft.sprites, pack, catalogue), [draft.sprites, pack, catalogue]);
  const thumbnail = useCallback((id: string) => spriteThumbnail(draft.sprites, id), [draft.sprites]);
  const pickAsset = useCallback((asset: string) => {
    setArmed(asset);
    setTool('paint');
    setSelected(undefined);
  }, []);
  const adapter = pack.adapter;
  const shown = strokeDoc ?? doc;
  const view: SceneDoc = {
    ...shown,
    layers: Object.fromEntries(
      Object.entries(shown.layers).map(([id, layer]) => [id, hidden.has(id) ? { ...layer, visible: false } : layer]),
    ),
  };
  const dirty = doc !== draft.saved;
  const updateHistory = (update: (history: History) => History) => {
    // A save can update the draft before React renders its new revision.
    const latest = drafts.get(draftKey) ?? draft;
    const history = update(latest.history);
    if (history !== latest.history) setDraft({ ...latest, history });
  };
  const commit = (next: SceneDoc, base = doc) =>
    updateHistory((history) =>
      record(history, base === history.present ? next : rebaseDraft(base, next, history.present)),
    );
  const paintLayer = (asset: string) => {
    const base = pack.layerFor(asset);
    return doc.layers[base]?.kind === 'tiles' ? base : undefined;
  };
  const selectedTile = selected ? tileAt(doc, selected) : undefined;

  function onPress(at: MapPointer): PressResult {
    if (tool === 'select') {
      if (!at.pick) {
        setSelected(undefined);
        return 'pan';
      }
      setSelected(at.pick);
      editorSfx('pickup');
      stroke.current = { start: doc, doc, dragging: at.pick };
      return 'drag';
    }
    if (!at.cell) return 'pan';
    stroke.current = { start: doc, doc };
    applyStroke(at);
    return 'drag';
  }

  function applyStroke(at: MapPointer) {
    const current = stroke.current;
    if (!current || !at.cell) return;
    if (current.dragging) {
      current.to = at.cell;
      const next = cellKey(at.cell) === current.dragging.cell ? undefined : at.cell;
      setDragTo((previous) => (sameCell(previous, next) ? previous : next));
      return;
    }
    const cellId = cellKey(at.cell);
    if (current.last === cellId) return;
    current.last = cellId;
    if (tool === 'paint' && armed) {
      const layer = paintLayer(armed);
      if (layer) current.doc = paint(current.doc, adapter, layer, at.cell, armed);
    } else if (tool === 'erase' && at.pick) {
      current.doc = erase(current.doc, adapter, at.pick);
    }
    setStrokeDoc(current.doc);
  }

  function onRelease(at: MapPointer) {
    const current = stroke.current;
    stroke.current = undefined;
    setStrokeDoc(undefined);
    setDragTo(undefined);
    if (!current) return;
    if (current.dragging) {
      const picked = tileAt(current.start, current.dragging);
      const latest = tileAt(doc, current.dragging);
      // The merged save may replace the tile under the pointer during the drag.
      if (picked !== latest && canonicalMapTileContent(picked) !== canonicalMapTileContent(latest)) {
        setSelected(undefined);
        return;
      }
      const to = at.cell ?? current.to;
      if (!to || cellKey(to) === current.dragging.cell) return;
      const next = move(doc, adapter, current.dragging, to);
      if (next !== doc) {
        commit(next);
        editorSfx('drop');
        setSelected({ layer: current.dragging.layer, cell: cellKey(to) });
      }
      return;
    }
    if (current.doc !== current.start) {
      commit(current.doc, current.start);
      editorSfx(tool === 'erase' ? 'delete' : 'drop');
    }
  }

  async function save(id: string, name: string) {
    if (pendingSaves.has(draftKey)) return;
    if (!canWrite()) throw new Error('This scene is read only');
    if (live && id === scene) {
      editorSfx('confirm');
      if (!(await autosaveFor(draftKey, gameId, scene, canWrite).flush())) throw new Error('Could not save the map');
      onSaved?.(id, mounted.current && canWrite());
      return;
    }
    pendingSaves.set(draftKey, undefined);
    notifyDraftListeners(draftKey);
    let result: Awaited<ReturnType<typeof saveEditorScene>> | undefined;
    try {
      editorSfx('confirm');
      if (id !== scene) {
        if (live && !(await autosaveFor(draftKey, gameId, scene, canWrite).flush())) {
          throw new Error('Could not save the current map');
        }
        if (!canWrite()) throw new Error('This scene is read only');
        const current = drafts.get(draftKey)?.history.present ?? doc;
        await saveEditorScene(gameId, id, {
          baseRev: 0,
          doc: { ...current, scene: id },
          label: name,
          createOnly: true,
        });
      } else {
        result = await saveEditorScene(gameId, scene, { baseRev: draft.rev, doc, label: 'Map maker' });
      }
    } finally {
      const latest = drafts.get(draftKey) ?? draft;
      const opened = pendingSaves.get(draftKey);
      pendingSaves.delete(draftKey);
      // A reopened editor can read an agent's newer revision before the earlier save response arrives.
      const newerRead = opened && opened.rev > (result?.rev ?? latest.rev) ? opened : undefined;
      const head = newerRead ?? result;
      if (head && head.rev >= latest.rev) {
        setDraft({
          ...latest,
          ...(newerRead && { name: newerRead.name, sprites: newerRead.sprites }),
          rev: head.rev,
          saved: head.doc,
          history: rebaseMapHistory(latest.history, result ? doc : latest.saved, head.doc),
        });
      } else {
        notifyDraftListeners(draftKey);
      }
    }
    onSaved?.(id, mounted.current && canWrite());
  }

  const tools: { id: Tool | 'layers'; label: string; icon: string }[] = [
    { id: 'select', label: 'Select and move', icon: 'pointer' },
    { id: 'paint', label: 'Paint', icon: 'brush' },
    { id: 'erase', label: 'Erase', icon: 'eraser' },
    { id: 'layers', label: 'Layers', icon: 'layers' },
  ];
  const ghost =
    tool === 'select' && dragTo && selectedTile
      ? { asset: selectedTile.asset, facing: selectedTile.facing ?? 'E', cell: dragTo }
      : tool === 'paint' && armed && hover && !stroke.current
        ? { asset: armed, facing: adapter.facings(armed)[0] ?? 'E', cell: hover }
        : undefined;

  return (
    <div className="map-editor">
      <MapCanvas
        doc={view}
        pack={pack}
        sprites={draft.sprites}
        {...(selected && selectedTile ? { selected } : {})}
        {...(ghost ? { ghost } : {})}
        {...(hover && tool !== 'select' ? { hover } : {})}
        inset={{ top: 116, bottom: trayInset.bottom + 16, right: trayInset.right }}
        onPress={onPress}
        onDrag={applyStroke}
        onRelease={onRelease}
        onCancel={() => {
          /* Two fingers mean looking around: the stroke or drag they interrupted leaves the map as it was. */
          stroke.current = undefined;
          setStrokeDoc(undefined);
          setDragTo(undefined);
        }}
        onHover={(at) => setHover((previous) => (sameCell(previous, at?.cell) ? previous : at?.cell))}
      >
        {tool === 'select' && selected && selectedTile && !dragTo ? (
          <GlassPane strong className="map-selection" role="toolbar" aria-label="Selected piece">
            <GlassOrb
              aria-label="Turn"
              disabled={adapter.facings(selectedTile.asset).length < 2}
              onClick={() => {
                commit(rotate(doc, adapter, selected));
                editorSfx('setting');
              }}
            >
              <Icon name="rotate" />
            </GlassOrb>
            <GlassOrb
              aria-label="Copy"
              onClick={() => {
                const copied = duplicate(doc, adapter, selected);
                if (copied.ref) {
                  commit(copied.doc);
                  editorSfx('drop');
                  setSelected(copied.ref);
                }
              }}
            >
              <Icon name="copy" />
            </GlassOrb>
            <GlassOrb
              aria-label="Delete"
              onClick={() => {
                commit(erase(doc, adapter, selected));
                editorSfx('delete');
                setSelected(undefined);
              }}
            >
              <Icon name="trash" />
            </GlassOrb>
          </GlassPane>
        ) : null}
      </MapCanvas>

      <GlassPane strong className="map-pill map-tools" role="toolbar" aria-label="Tools">
        {onScenes && (
          <GlassOrb size="sm" aria-label="Scenes" onClick={onScenes}>
            <Icon name="map" />
          </GlassOrb>
        )}
        {tools.map((entry) => (
          <GlassOrb
            key={entry.id}
            size="sm"
            aria-label={entry.label}
            pressed={entry.id === 'layers' ? layersOpen : tool === entry.id}
            onClick={() => {
              if (entry.id === 'layers') setLayersOpen((open) => !open);
              else {
                setTool(entry.id);
                if (entry.id !== 'select') setSelected(undefined);
              }
            }}
          >
            <Icon name={entry.icon} />
          </GlassOrb>
        ))}
        <GlassOrb
          size="sm"
          aria-label="Redo"
          disabled={draft.history.future.length === 0}
          onClick={() => {
            editorSfx('undo');
            updateHistory(redo);
          }}
        >
          <Icon name="redo" />
        </GlassOrb>
      </GlassPane>

      <GlassDevPanel
        ref={tray}
        title="Map"
        layout="map"
        className="map-tray"
        footer={
          <>
            <GlassButton
              size="sm"
              tone="ghost"
              disabled={draft.history.past.length === 0}
              onClick={() => {
                editorSfx('undo');
                updateHistory(undo);
              }}
            >
              Undo
            </GlassButton>
            <GlassButton
              size="sm"
              tone="go"
              aria-busy={saving}
              data-unchanged={!dirty}
              disabled={saving || !canWrite()}
              onClick={() => setSaveOpen(true)}
            >
              Save map
            </GlassButton>
          </>
        }
      >
        {layersOpen ? (
          <ul className="map-layers" aria-label="Layers">
            {Object.entries(doc.layers)
              .filter(([, layer]) => layer.kind === 'tiles')
              .sort(([, a], [, b]) => b.order - a.order)
              .map(([id]) => (
                <li key={id}>
                  <GlassMenuItem
                    aria-pressed={!hidden.has(id)}
                    onClick={() =>
                      setHidden((current) => {
                        const next = new Set(current);
                        if (next.has(id)) next.delete(id);
                        else next.add(id);
                        return next;
                      })
                    }
                  >
                    <Icon name={hidden.has(id) ? 'eyeOff' : 'eye'} />
                    {layerName(id)}
                  </GlassMenuItem>
                </li>
              ))}
          </ul>
        ) : (
          <MapPicks library={library} thumbnail={thumbnail} armed={armed} onPick={pickAsset} />
        )}
      </GlassDevPanel>
      {saveOpen && !suspendDialogs && (
        <MapSaveDialog scene={scene} name={draft.name} dirty={dirty} onClose={() => setSaveOpen(false)} onSave={save} />
      )}
    </div>
  );
}

function sameCell(left?: Cell, right?: Cell): boolean {
  return left?.x === right?.x && left?.y === right?.y;
}
