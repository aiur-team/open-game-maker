import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { ComponentType } from 'react';
import { MemoryRouter } from 'react-router';
import { vi } from 'vitest';
import { useStore } from 'zustand';

import type { ArenaPlacement, ArenaUpdate, DesignDoc, EditorCategory, Entity, TargetRef } from '@ogm/contracts/browser';

import { useArena, type ArenaControls } from '../arena';
import { useCanvasView } from '../canvas-view';
import type { GameFrameController } from '../frame';
import { createEditorSession } from '../session';
import type { EditorThing } from '../shell';
import { EditorShell } from '../shell/EditorShell';
import { renderEditor } from '../shell/shell.testing';
import { deleteEntityIntent } from '../transactions';
import { Canvas } from './Canvas';
import { Tools } from './Tools';

const STAGE = { left: 0, top: 44, width: 400, height: 800 };
/** Where the Trash button is on the page. */
export const TRASH = { x: 20, y: 200 };

/** An arena, a level of design entities, and a category with nothing to place. */
export const categories: EditorCategory[] = [
  {
    id: 'arena',
    label: 'Arena',
    icon: 'swords-crossed',
    canvas: 'arena',
    subcategories: [
      {
        id: 'monsters',
        label: 'Monsters',
        kind: 'assets',
        items: [
          { id: 'brute', label: 'Brute' },
          { id: 'scout', label: 'Scout' },
        ],
      },
      { id: 'foes', label: 'Foes', kind: 'test', items: [{ id: 'chief', label: 'Chief' }] },
    ],
  },
  {
    id: 'stage',
    label: 'Stage',
    icon: 'bricks',
    canvas: 'level',
    subcategories: [
      { id: 'props', label: 'Props', kind: 'assets', items: [{ id: 'crate', label: 'Crate' }] },
      { id: 'bosses', label: 'Bosses', kind: 'test', items: [{ id: 'boss', label: 'Boss' }] },
    ],
  },
  {
    id: 'sound',
    label: 'Sound',
    icon: 'music-note',
    subcategories: [{ id: 'mix', label: 'Mix', kind: 'controls', controls: ['enemy.speed'] }],
  },
];

/** The game's camera looks straight down: the picture is 10 wide and 20 deep. */
const positionAt = (x: number, y: number): [number, number, number] => [round(x * 10), 0, round(y * 20)];
const round = (value: number) => Math.round(value * 1000) / 1000;

type Refusal = { phase: 'edit'; operationId: string; message: string };

/** A running game that shows the layout and the design it is sent, and says where the things it is asked about are. */
function pretendGame(doc: DesignDoc) {
  const where = new Map<string, readonly number[]>();
  const showDesign = ({ entities }: DesignDoc) => {
    where.clear();
    for (const { id, props } of Object.values(entities))
      where.set(id, (props.pose as Entity & { position: number[] }).position);
  };
  showDesign(doc);
  let tracked: readonly string[] = [];
  let tell: (things: unknown[]) => void = () => {};
  let refuse: (failure: Refusal) => void = () => {};
  let applied: (result: { phase: 'close'; operationId: string }) => void = () => {};
  let sent = 0;
  let throwing = false;
  /* As the SDK does, only what moved since it was last said. */
  const said = new Map<string, string>();
  const report = () => {
    const things = tracked.map((id) => {
      const at = where.get(id);
      return at ? { id, x: at[0]! / 10, y: at[2]! / 20 } : { id, offscreen: true };
    });
    const moved = things.filter((thing) => said.get(thing.id) !== JSON.stringify(thing));
    for (const thing of moved) said.set(thing.id, JSON.stringify(thing));
    if (moved.length) tell(moved);
  };
  const controller = {
    editorArena: vi.fn(({ phase, layout }: ArenaUpdate) => {
      if (!throwing) where.clear();
      if (!throwing && phase !== 'close') for (const { id, position } of layout) where.set(id, position);
      throwing = false;
      report();
      return `arena-${++sent}`;
    }),
    onArenaError: (callback: typeof refuse) => ((refuse = callback), () => {}),
    onArenaApplied: (callback: typeof applied) => ((applied = callback), () => {}),
    setMode: vi.fn(),
    select: vi.fn(),
    state: () => ({}),
    applyDesign: vi.fn<GameFrameController['applyDesign']>((_rev, next) => {
      showDesign(next);
      report();
    }),
    pickAt: vi.fn<(x: number, y: number) => Promise<TargetRef[]>>(async () => []),
    project: vi.fn(async (x: number, y: number): Promise<[number, number, number] | null> => positionAt(x, y)),
    validatePlacement: vi.fn<GameFrameController['validatePlacement']>(async () => ({ ok: true })),
    trackThings: vi.fn((ids: readonly string[]) => {
      tracked = ids;
      said.clear();
      report();
      return true;
    }),
    onThings: (callback: typeof tell) => {
      tell = callback;
      return () => void (tell = () => {});
    },
  };
  return {
    controller,
    /** Leaves everything as it is on the next layout, which `refuse` then reports. */
    throwOnNext: () => void (throwing = true),
    refuse: () => refuse({ phase: 'edit', operationId: `arena-${sent}`, message: 'no room' }),
    closed: () => applied({ phase: 'close', operationId: `arena-${sent}` }),
  };
}

/** The design's crates by where they stand on the picture. */
export const crates = (places: Record<string, readonly [number, number]>, prefab = 'crate') =>
  ({
    schemaVersion: 1,
    globals: {},
    entities: Object.fromEntries(
      Object.entries(places).map(([id, [x, y]]) => [
        id,
        { id, prefab, level: 'yard', origin: 'creator', props: { pose: { position: positionAt(x, y) } } },
      ]),
    ),
  }) as DesignDoc;

/** The game's stage on the page, with the Trash button beside it. */
function pretendStage() {
  useCanvasView.setState({
    x: 0,
    y: 0,
    zoom: 1,
    inGame: undefined,
    places: new Map(),
    held: undefined,
    overTrash: false,
  });
  const stage = document.createElement('div');
  const picture = document.createElement('div');
  picture.className = 'game-frame';
  stage.append(picture);
  document.body.append(stage);
  const { left, top, width, height } = STAGE;
  stage.getBoundingClientRect = () => new DOMRect(left, top, width, height);
  /* The page has no layout here, so Hand's transform is applied to the picture's box by hand. */
  picture.getBoundingClientRect = () => {
    const now = useCanvasView.getState();
    const { x, y, zoom } = now.inGame === undefined ? now : { x: 0, y: 0, zoom: 1 };
    return new DOMRect(left + x, top + y, width * zoom, height * zoom);
  };
  document.elementFromPoint = (x, y) =>
    Math.hypot(x - TRASH.x, y - TRASH.y) < 22 ? (screen.queryByRole('button', { name: 'Trash' }) ?? stage) : stage;
  return { stage, picture };
}

/** A real session whose server takes everything. */
function savedSession(doc: DesignDoc, frame: GameFrameController) {
  const posted = vi.fn(async ({ baseRev }: { baseRev: number }) => ({ ok: true as const, rev: baseRev + 1 }));
  const snapshot = { rev: 1, buildId: 'b_01BX5ZZKBKACTAV9WEVGEMMVRZ', doc };
  const sessionStore = createEditorSession({
    sessionId: 'session',
    leaseToken: 1,
    snapshot,
    api: { postTransaction: posted, getSnapshot: async () => snapshot },
    applyDesign: (next, patches, rev, refused) => frame.applyDesign(rev, next, patches, refused),
  });
  return { sessionStore, posted };
}

type ToolsProps = Omit<Parameters<typeof renderEditor>[0] & object, 'session'> & {
  /** The open category. */
  at?: string;
  placed?: Record<string, readonly [number, number]>;
  doc?: DesignDoc;
  properties?: ComponentType<{ category: EditorCategory; thing: EditorThing }>;
  /** For a game that draws what is held. */
  holds?: Pick<GameFrameController, 'holdThing' | 'releaseThing'>;
  /** For a game that moves its own camera. */
  sees?: Pick<GameFrameController, 'supports' | 'setView' | 'onViewLost'>;
};

const SaysWhose = ({ thing }: { thing: EditorThing }) => <p>{thing.label} here</p>;

/**
 * The editor's canvas and tool nav over a pretend game, with the real arena, session and shell. The stage is 400 by 800
 * at (0, 44), and `placed` are brutes in the arena by where they stand on the picture.
 */
export async function openTools({
  size = 'portrait',
  at = 'arena',
  placed = {},
  doc = crates({}),
  manifest,
  properties = SaysWhose,
  holds,
  sees,
  ...props
}: ToolsProps = {}) {
  const { stage, picture } = pretendStage();
  const game = pretendGame(doc);
  const can = holds && { drawsHeld: () => true, ...holds };
  const controller = Object.assign(game.controller, can, sees) as unknown as GameFrameController;
  const { sessionStore, posted } = savedSession(doc, controller);
  const session = sessionStore.getState;
  // The shell's own helper makes its props; the arena is a hook, so it lives in the tree around the shell.
  const { shell, unmount } = renderEditor({ categories, size, ...props });
  unmount();
  let arena!: ArenaControls;
  type Now = { playing?: boolean; run?: number; room?: boolean; frame?: GameFrameController };
  function Editor({ playing = false, run = 0, room = false, frame = controller }: Now) {
    arena = useArena(controller, `game-${run}`, vi.fn(), false, !room);
    return (
      <EditorShell
        {...shell}
        manifest={
          {
            ...shell.manifest,
            ...{ gizmos: {}, capabilities: ['editor.project'], dimension: '3d', ...manifest },
          } as never
        }
        bar={{ ...shell.bar, playing }}
        session={useStore(sessionStore)}
        sessionStore={sessionStore}
        arena={arena}
        frame={frame}
        compareRoot={stage}
        onUndo={() => void session().undo()}
        onRedo={() => void session().redo()}
        onDelete={(id) => void session().submit(deleteEntityIntent(session().doc, id, 'Removed'))}
        slots={{
          tools: Tools,
          canvas: Canvas,
          properties,
        }}
      />
    );
  }
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const tree = (props: Now = {}) => (
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <Editor {...props} />
      </MemoryRouter>
    </QueryClientProvider>
  );
  const view = render(tree());
  if (at !== 'arena')
    act(() => screen.getByRole('button', { name: categories.find(({ id }) => id === at)!.label }).click());
  const layout = Object.entries(placed).map(([id, [x, y]]): ArenaPlacement => ({
    id,
    enemy: 'brute',
    position: positionAt(x, y),
  }));
  if (layout.length) act(() => void arena.edit(() => layout));
  if (layout.length) await act(() => session().rewind!(undefined));
  /* The mode switch has an Edit of its own. */
  const button = (name: string) =>
    document.querySelector<HTMLElement>(`[data-editor-tool="${name.toLowerCase()}"]`) ??
    screen.getByRole('button', { name });
  return {
    ...view,
    stage,
    picture,
    session,
    posted,
    game: { ...game.controller, closed: game.closed, throwOnNext: game.throwOnNext },
    arena: () => arena,
    button,
    /** The canvas as the creator touches it. */
    surface: () => screen.getByRole('application', { name: /on the canvas$/ }),
    choose(tool: 'Select' | 'Hand' | 'Trash' | 'Edit') {
      /* An upright phone folds the tools while properties are open (V2PlaceEdit). */
      act(() => screen.queryByRole('button', { name: /show the tools$/ })?.click());
      act(() => button(tool).click());
    },
    press: (name: string) => act(async () => button(name).click()),
    /** Where the arena's things are in the game, by id. */
    positions: () => Object.fromEntries(arena.layout.map(({ id, position }) => [id, position])),
    refuse: () => act(async () => game.refuse()),
    play: (playing: boolean) => view.rerender(tree({ playing })),
    /** Another run of the game, whose arena is empty. */
    restart: () => act(async () => view.rerender(tree({ run: 1 }))),
    reload: () => act(async () => view.rerender(tree({ frame: { ...controller } }))),
    joinRoom: () => act(async () => view.rerender(tree({ room: true }))),
  };
}

/** Lets the game's answers arrive. */
export const settle = () => act(() => new Promise((resolve) => setTimeout(resolve, 0)));

export type OpenEditor = Awaited<ReturnType<typeof openTools>>;

/** For afterEach. */
export function cleanUp() {
  cleanup();
  document.body.replaceChildren();
  vi.unstubAllGlobals();
}

export const KINDS = ['touch', 'mouse'] as const;

/** A creator's finger or mouse on the canvas. */
export function creator(kind: (typeof KINDS)[number]) {
  const hand = (editor: OpenEditor) => pointer(editor.surface(), kind);
  return {
    hand,
    async tap(editor: OpenEditor, x: number, y: number) {
      hand(editor).down(x, y);
      hand(editor).up(x, y);
      await settle();
    },
    async drag(editor: OpenEditor, from: readonly [number, number], ...to: (readonly [number, number])[]) {
      hand(editor).down(...from);
      for (const at of to) hand(editor).move(...at);
      hand(editor).up(...to.at(-1)!);
      await settle();
    },
  };
}

/** Presses keys one after the other. */
export async function keys(target: Element, ...names: string[]) {
  for (const key of names) fireEvent.keyDown(target, { key });
  await settle();
}

/** A place on the picture as a page point, 30 pixels up where the middle of a thing's box is. */
export const on = (x: number, y: number) => [x * 400, 44 + y * 800 - 30] as const;
export const rings = () => document.querySelectorAll('.selring').length;
/** What the open properties say. */
export const properties = () => screen.queryByText(/ here$/)?.textContent;

/** One finger or the mouse, by the page point it is at. */
export function pointer(element: Element, pointerType: 'touch' | 'mouse' = 'touch', pointerId = 1) {
  const at = (x: number, y: number) => ({
    pointerId,
    isPrimary: pointerId === 1,
    button: 0,
    pointerType,
    clientX: x,
    clientY: y,
  });
  return {
    down: (x: number, y: number) => fireEvent.pointerDown(element, at(x, y)),
    move: (x: number, y: number) => fireEvent.pointerMove(element, at(x, y)),
    up: (x: number, y: number) => fireEvent.pointerUp(element, at(x, y)),
    cancel: () => fireEvent.pointerCancel(element, at(0, 0)),
  };
}
