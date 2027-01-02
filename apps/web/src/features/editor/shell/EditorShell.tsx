import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ComponentType,
  type CSSProperties,
} from 'react';
import { createPortal } from 'react-dom';

import {
  CONTROLLER_CONTROL,
  withHostControls,
  type EditorCategory,
  type EditorSubcategory,
} from '@ogm/contracts/browser';

// First: the styles of the editor's own parts, which come with the imports below, go on top of the board's.
import '../../../components/glass/glass-editor-board.css';

import { useHasChips } from '../../build-chat/context-draft';
import { focusFirstControl, FocusZone } from '../../../lib/input';
import { designerFits, hasDrawnControls } from '../../controller-editor/designer/design-layout';
import { NO_BUILD_ID } from '../api';
import { EDITOR_FOCUS_ZONES } from '../focus';
import { FindThings } from '../find/FindThings';
import { useFinds } from '../find/use-finds';
import type { GameEditorProps } from '../GameEditor';
import { manifestControls } from '../manifest-controls';
import { loadSnapPrefs, saveSnapPrefs } from '../SnapPrefs';
import { PlayPanel } from '../play/PlayPanel';
import { usePlayMark } from '../play/PlayAnswer';
import { showsTests } from '../test-values';
import { ownLevelCategory, useOwnLevel } from '../scenes/own-level';
import { showsScenes } from '../scenes/use-waiting-scenes';
import {
  EditorShellContext,
  SEVERAL,
  type EditorCrumb,
  type EditorLeaf,
  type EditorShell,
  type EditorThing,
} from './context';
import { useNavState } from './nav-state';
import { useHudRoom } from './hud-room';
import { EditorHostsContext } from './panel-parts';
import { defaultTrail, PanelContent } from './PanelContent';
import { PanelNav } from './PanelNav';
import { useKeyboardRoom } from '../words/keyboard-room';
import { useCatalogueOpen } from '../place/catalogue-open';
import { useEditorSize } from './size';
import { editorSlots, panelSlot, type EditorSlots } from './slots';
import { standIns } from './stand-ins';
import { ToolNav } from './ToolNav';
import { TopBar } from './TopBar';
import { usePlayAfterSave } from '../play-after-save';
import '../../../components/glass/glass-editor-beside.css';

type Group = Extract<EditorSubcategory, { kind: 'group' }>;

/** The chip at a path, `['dressing', 'crypt']`; a missing step opens the first chip there. */
function chipAt(category: EditorCategory, [top, child]: readonly string[] = []): { group?: Group; chip: EditorLeaf } {
  const entry = category.subcategories.find(({ id }) => id === top) ?? category.subcategories[0]!;
  if (entry.kind !== 'group') return { chip: entry };
  return { group: entry, chip: entry.subcategories.find(({ id }) => id === child) ?? entry.subcategories[0]! };
}

/** Whether the maker can set every player's on-screen controls here: kept with the game, and never work for an agent. */
const canSetControls = ({ manifest, session }: GameEditorProps) =>
  manifest.inputs !== undefined &&
  designerFits(manifest.inputs) &&
  /* What was saved stays within reach, even if the game no longer shows controls of its own. */
  (hasDrawnControls(manifest.inputs) || session.doc.globals[CONTROLLER_CONTROL.id] != null) &&
  !session.readOnly &&
  !session.ephemeral &&
  session.buildId !== NO_BUILD_ID;

/** Which category, chip, gear and thing are open. Each category keeps its last chip. `scene` is the address's. */
function useEditorPlace(gameId: string, categories: readonly EditorCategory[], scene: string | undefined) {
  const [categoryId, setCategoryId] = useState(() => ownLevelCategory(gameId, scene));
  const goAlong = useOwnLevel(gameId, categories, scene);
  const [chips, setChips] = useState<Record<string, readonly string[]>>({});
  const [settings, openSettings] = useState<'scene' | 'category'>();
  const [thing, openProperties] = useState<EditorThing>();
  const category = categories.find(({ id }) => id === categoryId) ?? categories[0];
  const [linked, setLinked] = useState<string>();
  /* A link to a map scene opens a category that shows it. After that the creator picks the category. */
  if (scene !== linked) {
    setLinked(scene);
    const map = categories.find(showsScenes);
    if (scene && map && !showsScenes(category)) setCategoryId(map.id);
  }
  const [shown, setShown] = useState<string | undefined>(category?.id);
  const show = (id: string | undefined) => {
    setShown(id);
    openSettings(undefined);
    openProperties(undefined);
  };
  /* The game hid the open category or brought it back: what was open in the last one does not follow. */
  if (category?.id !== shown) show(category?.id);
  const open = (id: string, ...path: string[]) => {
    if (path.length > 0 || category?.id === id) setChips((current) => ({ ...current, [id]: path }));
    setCategoryId(id);
    show(id);
    goAlong(id);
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
  const catalogueOpen = useCatalogueOpen(({ open }) => open);
  const nav = useNavState(gameId, size);
  usePlayMark(sessionStore, bar.playing);
  const play = usePlayAfterSave(gameId, bar.onPlay);
  const controls = useMemo(() => withHostControls(manifestControls(manifest)), [manifest]);
  const categories = (manifest.editorCategories ?? []).filter(({ id }) => editor.panelState?.[id]?.visible !== false);
  const scene = new URLSearchParams(editor.editorSearch).get('scene') ?? undefined;
  const { group, chip, ...place } = useEditorPlace(gameId, categories, scene);
  const { category, settings, thing, openProperties } = place;
  const sceneOpen = showsScenes(category) && scene !== undefined && slots.sceneSettings !== undefined;
  const hasSettings = (of: EditorCategory | undefined) =>
    Boolean(of?.settings || of?.canvas || showsTests(of, arena?.tests));
  const controlsHome = canSetControls(editor) ? (categories.find(hasSettings) ?? categories[0]) : undefined;
  const hasDefaultControls = category !== undefined && category === controlsHome;
  const gear = sceneOpen ? 'scene' : hasSettings(category) || hasDefaultControls ? 'category' : undefined;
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
  /* The arena belongs to its category, or to the chips that test in it. Leaving them gives taps and Play back to the game. */
  const inArena = category?.canvas === 'arena' || chip?.kind === 'test';
  useEffect(() => (inArena ? () => arenaRef.current?.close() : undefined), [category?.id, inArena]);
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
    hasDefaultControls,
    folded: nav.collapsed.panel ?? false,
    fold: (folded) => nav.setCollapsed('panel', folded),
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
    play,
    edit: bar.onEdit,
    controls,
    editor,
    sessionStore,
  };

  const slot = <K extends keyof typeof standIns>(name: K) => (slots[name] ?? standIns[name]) as EditorSlots[K];
  const Tools = slot('tools');
  const Canvas = slot('canvas');
  const Properties = slot('properties');
  const finds = useFinds(shell);
  const hasChips = useHasChips(editor.chatKey);
  const picked = category && thing ? <Properties category={category} thing={thing} /> : null;
  const properties = finds ? <FindThings /> : picked;
  const bare = properties !== null && size !== 'desktop';
  const { room: keyboard, moved } = useKeyboardRoom();
  const places = categories.some(({ canvas }) => canvas);
  /* The boards fold the tools on an upright phone unless there are cards to place, and on any phone while the message
     bar is taller for what goes along (prototypes/ui/editor-chat-context); a creator's own choice wins. Select stays
     in reach while it adds one thing after the other. */
  const toolsFolded =
    size === 'portrait' &&
    (dragging ||
      catalogueOpen ||
      (nav.collapsed.tools ??
        (hasChips ||
          finds ||
          chip?.kind !== 'assets' ||
          settings !== undefined ||
          (thing !== undefined && thing.id !== SEVERAL))));
  const toolsCollapsed =
    size === 'portrait'
      ? toolsFolded
      : (size === 'landscape' && keyboard > 0) || (nav.collapsed.tools ?? (size === 'landscape' && hasChips));
  const shows = settings ? 'settings' : bare ? 'properties' : chip && panelSlot(chip, controls);
  /* The boards fill the page with the game, except one whose picture has a fixed, wide shape (V2RestoreBound). Without
     the tools it has their room as well (V2LokiArena). */
  const { fit, minLogical } = manifest.presentation;
  const framed = fit === 'fixed' && minLogical.w > minLogical.h && !bar.playing;
  const stage = editor.compareRoot;
  useHudRoom(stage, !framed && !bar.playing);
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
          data-catalogue={catalogueOpen || undefined}
          data-tools={toolsCollapsed ? undefined : 'open'}
          data-dragging={dragging || undefined}
          data-shows={shows}
          data-framed={framed ? (places ? 'beside-tools' : 'wide') : undefined}
          data-playing={bar.playing || undefined}
          data-keyboard={keyboard > 0 || undefined}
          style={
            keyboard > 0
              ? ({ '--keyboard': `${keyboard}px`, '--keyboard-moved': `${moved}px` } as CSSProperties)
              : undefined
          }
          data-safe-area={manifest.capabilities?.includes('safe-area') || undefined}
          onFocus={focusFirstControl}
        >
          <FocusZone id={EDITOR_FOCUS_ZONES.bar} className="ctop">
            <TopBar
              bar={{ ...bar, onPlay: play }}
              collapsed={nav.collapsed.categories ?? false}
              folded={nav.collapsed.panel ?? false}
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
                trail={bare && finds ? [{ label: 'Placed' }] : (slotTrail ?? defaultTrail(shell, group))}
                toolsRef={setToolsHost}
                chipsRef={setChipsHost}
                section={bare ? undefined : properties}
                bare={bare}
                finds={finds}
                headed={shows === 'words'}
              >
                {bare ? properties : <PanelContent slots={slots} category={category} />}
              </PanelNav>
            </FocusZone>
          ) : null}
          {bar.playing ? (
            <PlayPanel
              collapsed={nav.collapsed.play ?? true}
              onCollapse={(collapsed) => nav.setCollapsed('play', collapsed)}
            />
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
