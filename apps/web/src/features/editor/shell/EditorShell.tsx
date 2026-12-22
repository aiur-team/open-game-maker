import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ComponentType,
  type FocusEvent,
} from 'react';
import { createPortal } from 'react-dom';

import type { EditorCategory, EditorSubcategory } from '@ogm/contracts/browser';

import { FocusZone } from '../../../lib/input';
import { EDITOR_FOCUS_ZONES } from '../focus';
import type { GameEditorProps } from '../GameEditor';
import { manifestControls } from '../manifest-controls';
import { loadSnapPrefs, saveSnapPrefs } from '../SnapPrefs';
import { EditorShellContext, type EditorCrumb, type EditorLeaf, type EditorShell, type EditorThing } from './context';
import { useNavState } from './nav-state';
import { EditorHostsContext } from './panel-parts';
import { defaultTrail, PanelContent } from './PanelContent';
import { PanelNav } from './PanelNav';
import { useEditorSize } from './size';
import { editorSlots, panelSlot, type EditorSlots } from './slots';
import { standIns } from './stand-ins';
import { ToolNav } from './ToolNav';
import { TopBar } from './TopBar';
import '../../../components/glass/glass-editor-board.css';

type Group = Extract<EditorSubcategory, { kind: 'group' }>;

/** The chip at a path, `['dressing', 'crypt']`; a missing step opens the first chip there. */
function chipAt(category: EditorCategory, [top, child]: readonly string[] = []): { group?: Group; chip: EditorLeaf } {
  const entry = category.subcategories.find(({ id }) => id === top) ?? category.subcategories[0]!;
  if (entry.kind !== 'group') return { chip: entry };
  return { group: entry, chip: entry.subcategories.find(({ id }) => id === child) ?? entry.subcategories[0]! };
}

/** Which category, chip, gear and thing are open. Each category keeps its last chip. */
function useEditorPlace(categories: readonly EditorCategory[], leave: (category: EditorCategory) => void) {
  const [categoryId, setCategoryId] = useState<string>();
  const [chips, setChips] = useState<Record<string, readonly string[]>>({});
  const [settings, openSettings] = useState<'scene' | 'category'>();
  const [thing, openProperties] = useState<EditorThing>();
  const category = categories.find(({ id }) => id === categoryId) ?? categories[0];
  const open = (id: string, ...path: string[]) => {
    if (category && category.id !== id) leave(category);
    if (path.length > 0 || category?.id === id) setChips((current) => ({ ...current, [id]: path }));
    setCategoryId(id);
    openSettings(undefined);
    openProperties(undefined);
  };
  return {
    category,
    ...(category ? chipAt(category, chips[category.id]) : {}),
    settings,
    thing,
    open,
    openSettings,
    openProperties,
  };
}

/** The shoulder buttons focus a whole nav, which has no box of its own to steer from: its first control takes over. */
function focusFirstControl({ target }: FocusEvent<HTMLElement>) {
  if (target.matches('[data-focus-zone]'))
    target.querySelector<HTMLElement>('a[href], button:not(:disabled), input:not(:disabled)')?.focus();
}

/**
 * Editor v2's frame (#3013), from the V2CellarArena, V2DuskArena, V2RestoreBound and V2NavCollapsed boards: the top bar
 * with the category tiles, the tool nav on the left, and the bottom drawer on an upright phone or the right panel
 * otherwise, over the running game. The chat stays the workspace's own, pinned under all of it. What goes in each place
 * comes from `../slots/`.
 */
export function EditorShell({
  slots = editorSlots,
  ...editor
}: GameEditorProps & { slots?: Partial<EditorSlots> & { layers?: readonly ComponentType[] } }) {
  const { gameId, manifest, session, sessionStore, bar, arena } = editor;
  const size = useEditorSize();
  const nav = useNavState(gameId, size);
  const controls = useMemo(() => manifestControls(manifest), [manifest]);
  const categories = (manifest.editorCategories ?? []).filter(({ id }) => editor.panelState?.[id]?.visible !== false);
  const { group, chip, ...place } = useEditorPlace(categories, (left) => {
    if (left.canvas === 'arena' || arena?.active) arena?.close();
  });
  const { category, settings, thing, openProperties } = place;
  const scene = new URLSearchParams(editor.editorSearch).get('scene') ?? undefined;
  const sceneOpen = category?.canvas === 'scene' && scene !== undefined && slots.sceneSettings !== undefined;
  const gear = sceneOpen ? 'scene' : category?.settings || category?.canvas ? 'category' : undefined;
  const [dragging, setDragging] = useState(false);
  const [slotTrail, setTrail] = useState<readonly EditorCrumb[]>();
  const [toolsHost, setToolsHost] = useState<HTMLElement | null>(null);
  const [chipsHost, setChipsHost] = useState<HTMLElement | null>(null);
  const [overlay, setOverlay] = useState<HTMLElement | null>(null);
  const hosts = useMemo(
    () => ({ tools: toolsHost, chips: chipsHost, overlay, setTrail }),
    [toolsHost, chipsHost, overlay],
  );

  const arenaRef = useRef(arena);
  arenaRef.current = arena;
  useEffect(() => () => arenaRef.current?.close(), []);
  useEffect(() => {
    if (session.readOnly && !arenaRef.current?.recoveryRequired) arenaRef.current?.close(true);
  }, [session.readOnly]);

  const [snap, setSnap] = useState(() => loadSnapPrefs(gameId, manifest.grid?.size ?? 1));
  const { onCanvasChange } = editor;
  useLayoutEffect(() => onCanvasChange?.({ snap }), [onCanvasChange, snap]);
  const setTool = useCallback((tool: string) => sessionStore.getState().setTool(tool), [sessionStore]);
  const shell: EditorShell = {
    gameId,
    size,
    categories,
    subcategory: chip,
    scene,
    ...place,
    tool: session.tool,
    setTool,
    snap,
    setSnap: (next) => {
      setSnap(next);
      saveSnapPrefs(gameId, next);
    },
    dragging,
    setDragging,
    playing: bar.playing,
    play: bar.onPlay,
    edit: bar.onEdit,
    controls,
    editor,
    sessionStore,
  };

  const slot = <K extends keyof typeof standIns>(name: K) => (slots[name] ?? standIns[name]) as EditorSlots[K];
  const Tools = slot('tools');
  const Canvas = slot('canvas');
  const Properties = slot('properties');
  const properties = category && thing ? <Properties key={thing.id} category={category} thing={thing} /> : null;
  const places = categories.some(({ canvas }) => canvas);
  /* The boards fold the tools on an upright phone unless there are cards to place; a creator's own choice wins. */
  const toolsFolded =
    size === 'portrait' &&
    (dragging || (nav.collapsed.tools ?? (chip?.kind !== 'assets' || settings !== undefined || thing !== undefined)));
  const toolsCollapsed = size === 'portrait' ? toolsFolded : (nav.collapsed.tools ?? false);
  const shows = settings ? 'settings' : thing && size !== 'desktop' ? 'properties' : chip && panelSlot(chip, controls);
  /* The boards fill the page with the game, except one whose picture has a fixed, wide shape (V2RestoreBound). */
  const { fit, minLogical } = manifest.presentation;
  const framed = fit === 'fixed' && minLogical.w > minLogical.h && !bar.playing;
  const stage = editor.compareRoot;
  useLayoutEffect(() => {
    if (!framed) return;
    stage?.style.setProperty('--stage-ratio', `${minLogical.w} / ${minLogical.h}`);
    return () => void stage?.style.removeProperty('--stage-ratio');
  }, [framed, stage, minLogical.w, minLogical.h]);

  return (
    <EditorShellContext.Provider value={shell}>
      <EditorHostsContext.Provider value={hosts}>
        <div
          className="ogm-board cat ev"
          data-size={size}
          data-tools={toolsCollapsed ? undefined : 'open'}
          data-shows={shows}
          data-framed={framed || undefined}
          onFocus={focusFirstControl}
        >
          <FocusZone id={EDITOR_FOCUS_ZONES.bar} className="ctop">
            <TopBar
              bar={bar}
              collapsed={nav.collapsed.categories ?? false}
              onCollapse={(collapsed) => nav.setCollapsed('categories', collapsed)}
            />
          </FocusZone>
          {category && places && !bar.playing ? (
            <FocusZone id={EDITOR_FOCUS_ZONES.rail}>
              <ToolNav collapsed={toolsCollapsed} onCollapse={(collapsed) => nav.setCollapsed('tools', collapsed)}>
                <Tools />
              </ToolNav>
            </FocusZone>
          ) : null}
          {category && !bar.playing ? (
            <FocusZone id={EDITOR_FOCUS_ZONES.palette} className={size === 'portrait' ? 'stack' : undefined}>
              <PanelNav
                collapsed={(nav.collapsed.panel ?? false) && !thing}
                onCollapse={(collapsed) => {
                  if (collapsed) openProperties(undefined);
                  nav.setCollapsed('panel', collapsed);
                }}
                group={group?.id}
                gear={gear}
                trail={slotTrail ?? defaultTrail(shell, group)}
                toolsRef={setToolsHost}
                chipsRef={setChipsHost}
                section={size === 'desktop' ? properties : undefined}
              >
                {properties && size !== 'desktop' ? properties : <PanelContent slots={slots} category={category} />}
              </PanelNav>
            </FocusZone>
          ) : null}
          <div className="overlay" ref={setOverlay} />
        </div>
        {stage
          ? createPortal(
              <>
                <Canvas />
                {slots.layers?.map((Layer, index) => (
                  <Layer key={index} />
                ))}
              </>,
              stage,
            )
          : null}
      </EditorHostsContext.Provider>
    </EditorShellContext.Provider>
  );
}
