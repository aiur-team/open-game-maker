import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import type { EditorLibrary, SceneDoc } from '@ogm/contracts/browser';

import { Icon } from '../../../components/Icon';
import { GlassButton, GlassDevPanel, GlassMenuItem, GlassOrb, GlassPane } from '../../../components/glass';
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
import './map-editor.css';

type Tool = 'select' | 'paint' | 'erase';
type Draft = { rev: number; name?: string; saved: SceneDoc; history: History; sprites: Sprites };

/**
 * Unsaved work per scene, kept while the page lives: Play leaves edit mode and unmounts the editor, and coming back
 * must find the edits where they were (edit → play → edit, as in the Goblin Cellar proof of concept).
 */
const drafts = new Map<string, Draft>();
const draftListeners = new Map<string, Set<() => void>>();
const pendingSaves = new Map<string, EditorScene | undefined>();

function notifyDraftListeners(key: string) {
  for (const listener of draftListeners.get(key) ?? []) listener();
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
};

/** The map maker (#1209): the editable scene and its placement tools, with the EditorPicks sheet. */
export function MapEditor(props: MapEditorProps) {
  return <MapEditorScene key={`${props.gameId}/${props.scene}`} {...props} />;
}

function MapEditorScene({ gameId, scene, catalogue, suspendDialogs, onOpen, onSaved, onScenes }: MapEditorProps) {
  const key = `${gameId}/${scene}`;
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
    drafts.set(key, next);
    notifyDraftListeners(key);
  };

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
        // Keep history during a save or when this read brings no newer revision.
        if (held && (pendingSaves.has(key) || held.rev >= opened.rev)) {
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
      {...{ gameId, scene, draft, pack, setDraft, saving, catalogue, suspendDialogs, onSaved, onScenes }}
    />
  );
}

function MapEditorReady({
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
    current.doc = rebaseMapDraft(current.start, current.doc, doc);
    current.start = doc;
    setStrokeDoc(current.doc);
  }, [doc]);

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
  const commit = (next: SceneDoc) => setDraft({ ...draft, history: record(draft.history, next) });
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
      commit(current.doc);
      editorSfx(tool === 'erase' ? 'delete' : 'drop');
    }
  }

  async function save(id: string, name: string) {
    const key = `${gameId}/${scene}`;
    if (pendingSaves.has(key)) return;
    pendingSaves.set(key, undefined);
    notifyDraftListeners(key);
    let result: Awaited<ReturnType<typeof saveEditorScene>> | undefined;
    try {
      editorSfx('confirm');
      if (id !== scene) {
        await saveEditorScene(gameId, id, { baseRev: 0, doc: { ...doc, scene: id }, label: name, createOnly: true });
      } else {
        result = await saveEditorScene(gameId, scene, { baseRev: draft.rev, doc, label: 'Map maker' });
      }
    } finally {
      const latest = drafts.get(key) ?? draft;
      const opened = pendingSaves.get(key);
      pendingSaves.delete(key);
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
        notifyDraftListeners(key);
      }
    }
    onSaved?.(id, mounted.current);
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
            setDraft({ ...draft, history: redo(draft.history) });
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
                setDraft({ ...draft, history: undo(draft.history) });
              }}
            >
              Undo
            </GlassButton>
            <GlassButton
              size="sm"
              tone="go"
              aria-busy={saving}
              data-unchanged={!dirty}
              disabled={saving}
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
