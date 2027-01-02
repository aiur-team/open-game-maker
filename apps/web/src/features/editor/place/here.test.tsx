import { act, cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { use } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { pointOf, type EditorCategory, type SceneDoc, type SceneHere, type Vec3 } from '@ogm/contracts/browser';

import { notifyState } from '../../../lib/notify/slice';
import { AssetBrowserCarryContext } from '../../../components/glass/asset-browser/carry';
import { useCanvasView } from '../canvas-view';
import { packFor } from '../map/pack';
import { Canvas } from '../tools/Canvas';
import { usePlacedThings, type CanvasThings } from '../tools/placed-things';
import { Tools } from '../tools/Tools';
import { pointer, settle } from '../tools/tools.testing';
import { AssetCards } from './AssetCards';
import { Catalogue } from './Catalogue';
import { PlaceLayer } from './PlaceLayer';
import { openEditor, stubAssets } from './place.testing';
import { mapCategory } from './scene.testing';

vi.mock('../../energy/api', () => ({ useEnergy: () => ({ data: undefined }) }));
vi.mock('../../../lib/api/session', () => ({
  useSession: () => ({ data: { user: { id: 'creator' } }, isPending: false }),
}));
/* The catalogue with one piece in it, of the kind that the card Rug is. */
vi.mock('../../../components/asset-browser/AssetBrowser', () => ({
  AssetBrowser: function Browser() {
    const carry = use(AssetBrowserCarryContext);
    const piece = { id: 't1:dungeon/carpet@1', name: 'Carpet' };
    return (
      <button type="button" onPointerDown={(event) => carry?.press(piece as never, event)}>
        Carpet
      </button>
    );
  },
}));
vi.mock('../SceneryThumbnail', () => ({ SceneryThumbnail: () => null }));

/** The picture is 6 cells wide and 12 deep; the panel covers all below the sixth row. */
const [WIDE, DEEP] = [6, 12];
const onPage = (x: number, y: number) => [((x + 0.5) / WIDE) * 400, 44 + ((y + 0.5) / DEEP) * 800] as const;

const doc = (packAdapter: string, layers: SceneDoc['layers']): SceneDoc => ({
  ...{ schemaVersion: 1, game: 'game', scene: 'stand-in', packAdapter, bounds: { width: 6, height: 6 } },
  ...{ layers, objects: {}, hd2d: {} },
});
/** A turned room of models in a 3D game, and a flat one of tiles: nothing but what the game hands over differs. */
const ROOMS: [string, Pick<SceneHere, 'doc' | 'ground'>][] = [
  ['models', { doc: doc('models-3d', {}), ground: { origin: [10, 1, -4], x: [0, 0, 2], y: [-2, 0, 0] } }],
  [
    'tiles',
    {
      doc: doc('smallscaleint', {
        floor: { kind: 'tiles', order: 0, tiles: {} },
        decor: { kind: 'tiles', order: 2, tiles: {} },
      }),
      ground: { origin: [0, 0, 0], x: [1, 0, 0], y: [0, 1, 0] },
    },
  ],
];

const sent: { path: string; method: string; body: Record<string, unknown> }[] = [];
function stubServer() {
  sent.length = 0;
  stubAssets();
  const others = fetch;
  vi.stubGlobal('fetch', async (input: string, init?: RequestInit) => {
    const path = new URL(input, 'https://ogm.invalid').pathname.replace(/^.*\/editor\/scenes/, '');
    if (!init?.method || init.method === 'GET' || path.startsWith('/api')) return others(input, init);
    const body = JSON.parse(String(init.body)) as Record<string, unknown>;
    sent.push({ path, method: init.method, body });
    if (path === '') return Response.json({ rev: 1, doc: { ...doc('models-3d', {}), scene: 'scene-1' } });
    return Response.json({ rev: Number(body.baseRev ?? 1) + 1, doc: body.doc, saved: true });
  });
}

/** A running game with a place to stand in: it shows each document it gets and says where the things in it are. */
function pretendGame(here: SceneHere) {
  let shown = here.doc;
  let tracked: readonly string[] = [];
  let tell: (things: unknown[]) => void = () => {};
  const report = () => {
    const drawn = packFor(shown, {})!.draw(shown);
    tell(
      tracked.map((id) => {
        const piece = drawn.find(({ unit }) => unit === id);
        return piece ? { id, x: (piece.x + 0.5) / WIDE, y: (piece.y + 0.5) / DEEP } : { id, offscreen: true };
      }),
    );
  };
  return {
    supports: (name: string) => name === 'scene.here',
    sceneHere: vi.fn(async () => ({ ok: true as const, here })),
    applyHere: vi.fn(async (next: SceneDoc) => {
      shown = next;
      report();
    }),
    pickAt: async () => [],
    trackThings: (ids: readonly string[]) => {
      tracked = ids;
      report();
      return true;
    },
    onThings: (callback: typeof tell) => ((tell = callback), () => {}),
    pieces: () =>
      packFor(shown, {})!
        .draw(shown)
        .map(({ x, y }) => `${x},${y}`)
        .sort(),
  };
}

let things!: CanvasThings;
const Things = () => ((things = usePlacedThings()), null);

async function openRoom(given: Pick<SceneHere, 'doc' | 'ground'>, key: string, category = mapCategory) {
  const here = { ...given, key, fields: { chance: 3 }, taken: [{ x: 4, y: 1 }] };
  const game = pretendGame(here);
  const project = vi.fn(async (x: number, y: number): Promise<Vec3 | null> =>
    pointOf(here.ground, { x: Math.floor(x * WIDE), y: Math.floor(y * DEEP) }),
  );
  const editor = openEditor({
    categories: [category],
    project,
    running: game as never,
    slots: { assets: AssetCards, layers: [PlaceLayer, Things, Catalogue], tools: Tools, canvas: Canvas },
  });
  await settle();
  const surface = () => screen.getByRole('application', { name: /on the canvas$/ });
  return {
    ...editor,
    game,
    surface,
    async place(card: string, x: number, y: number) {
      /* One that was refused is still in hand. */
      if (!screen.queryByRole('application', { name: `Place ${card}` }))
        fireEvent.click(screen.getByRole('button', { name: card }));
      const [clientX, clientY] = onPage(x, y);
      fireEvent.click(screen.getByRole('application', { name: `Place ${card}` }), { clientX, clientY });
      await settle();
    },
    async drag(from: readonly [number, number], to: readonly [number, number]) {
      const mouse = pointer(surface(), 'mouse');
      const [x, y] = onPage(...from);
      mouse.down(x, y - 10);
      mouse.move(onPage(...to)[0], onPage(...to)[1] - 10);
      mouse.up(onPage(...to)[0], onPage(...to)[1] - 10);
      await settle();
    },
    async key(key: string, ctrlKey = false) {
      fireEvent.keyDown(document.body, { key, ctrlKey });
      await settle();
    },
  };
}

beforeEach(() => {
  localStorage.clear();
  localStorage.setItem('ogm.editor.nav.game', '{"portrait":{"tools":false}}');
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
  useCanvasView.setState({ x: 0, y: 0, zoom: 1, places: new Map(), held: undefined });
  stubServer();
});
afterEach(() => {
  cleanup();
  document.body.replaceChildren();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it.each(ROOMS)(
  'a room of %s takes a card, moves, copies and removes it, and each is one step',
  async (kind, given) => {
    const room = await openRoom(given, `steps-${kind}`);
    // The stairs are not the scene's, so nothing may stand on them.
    await room.place('Floor', 4, 1);
    expect(room.game.pieces()).toEqual([]);
    await room.place('Floor', 1, 2);
    expect(room.game.pieces()).toEqual(['1,2']);
    expect(room.sessionStore.getState().selection).toHaveLength(1);
    await room.drag([1, 2], [3, 4]);
    expect(room.game.pieces()).toEqual(['3,4']);
    await room.key('d', true);
    expect(room.game.pieces()).toHaveLength(2);
    await room.key('Delete');
    expect(room.game.pieces()).toEqual(['3,4']);

    for (const left of [2, 1, 1, 0]) {
      await room.key('z', true);
      expect(room.game.pieces()).toHaveLength(left);
    }
    // Changes of one room are one scene, which has the game's own values and goes to its players.
    await waitFor(() => expect(sent.some(({ method }) => method === 'PATCH')).toBe(true));
    expect(sent.filter(({ path, method }) => path === '' && method === 'POST')).toHaveLength(1);
    expect(sent.find(({ method }) => method === 'PATCH')).toMatchObject({
      path: '/scene-1',
      body: { fields: { chance: 3 }, inPool: true },
    });
    // A design change would start the run again.
    expect(room.sessionStore.getState().submit).not.toHaveBeenCalled();
  },
  20_000,
);

it.each(ROOMS)('moves a thing of a room of %s beside another, as one step (#4482)', async (kind, given) => {
  const room = await openRoom(given, `beside-${kind}`);
  await room.place('Floor', 1, 1);
  const [one] = room.sessionStore.getState().selection;
  await room.place('Floor', 3, 4);
  const [door] = room.sessionStore.getState().selection;
  await act(async () => expect(await things.moveBeside([one!], door!)).toBe(true));
  await settle();
  expect(room.game.pieces()).toEqual(['2,3', '3,4']);
  await room.key('z', true);
  expect(room.game.pieces()).toEqual(['1,1', '3,4']);
});

it('goes on after Play in the same room, with its steps', async () => {
  const room = await openRoom(ROOMS[0]![1], 'play');
  await room.place('Rug', 1, 2);
  await act(async () => room.play(true));
  await waitFor(() => expect(sent.filter(({ path }) => path.endsWith('/revisions'))).toHaveLength(1));
  await act(async () => room.play(false));
  await settle();
  expect(room.game.sceneHere).toHaveBeenCalledTimes(2);
  expect(room.game.pieces()).toEqual(['1,2']);
  await room.key('z', true);
  expect(room.game.pieces()).toEqual([]);
});

/** The server holds or fails what the creator saves: `POST` to the scenes, a new one or a revision. */
function serveSaves(answer: (path: string, init: RequestInit) => Promise<Response> | undefined) {
  const serve = fetch;
  vi.stubGlobal(
    'fetch',
    (input: string, init?: RequestInit) =>
      (init?.method === 'POST' && answer(new URL(input, 'https://ogm.invalid').pathname, init)) || serve(input, init),
  );
}
const objectsOf = (save: (typeof sent)[number] | undefined) => Object.keys((save?.body.doc as SceneDoc).objects);

it('Play waits for the pieces placed while the first save was out (issue 5230)', async () => {
  let answer!: () => void;
  const held = new Promise<void>((resolve) => (answer = resolve));
  const serve = fetch;
  serveSaves((path, init) => (path.endsWith('/editor/scenes') ? held.then(() => serve(path, init)) : undefined));
  const room = await openRoom(ROOMS[0]![1], 'queued');
  for (const x of [1, 2, 3]) await room.place('Rug', x, 2);
  fireEvent.click(screen.getByRole('button', { name: 'Play' }));
  await settle();
  expect(room.onPlay).not.toHaveBeenCalled();
  answer();
  await waitFor(() => expect(room.onPlay).toHaveBeenCalledOnce());
  expect(objectsOf(sent.filter(({ path }) => path.endsWith('/revisions')).at(-1))).toHaveLength(3);
});

it('Play waits for the pieces carried in from the catalogue too (issue 5151)', async () => {
  let answer!: () => void;
  const held = new Promise<void>((resolve) => (answer = resolve));
  const serve = fetch;
  serveSaves((path, init) => (path.endsWith('/editor/scenes') ? held.then(() => serve(path, init)) : undefined));
  const chips = mapCategory.subcategories!.map((chip) => ({ ...chip, catalogue: { path: ['visual', 'props'] } }));
  const room = await openRoom(ROOMS[0]![1], 'carried', { ...mapCategory, subcategories: chips } as EditorCategory);
  for (const x of [1, 2, 3]) {
    if (!screen.queryByRole('button', { name: 'Carpet' }))
      fireEvent.click(document.querySelector('.ev .tools .catalogue')!);
    const mouse = pointer(await screen.findByRole('button', { name: 'Carpet' }), 'mouse');
    mouse.down(60, 700);
    mouse.move(...onPage(x, 2));
    mouse.up(...onPage(x, 2));
    await settle();
  }
  fireEvent.click(screen.getByRole('button', { name: 'Play' }));
  await settle();
  expect(room.onPlay).not.toHaveBeenCalled();
  answer();
  await waitFor(() => expect(room.onPlay).toHaveBeenCalledOnce());
  const saved = sent.filter(({ path }) => path.endsWith('/revisions')).at(-1)!.body.doc as SceneDoc;
  expect(Object.values(saved.objects)).toHaveLength(3);
  expect(JSON.stringify(saved.objects)).toContain('t1:dungeon/carpet@1');
});

it('says Not saved at Play, and a reload brings the pieces back (issue 5230)', async () => {
  const account = (userId: string) =>
    act(() => void window.dispatchEvent(new CustomEvent('ogm:access-state', { detail: { userId } })));
  account('creator');
  const room = await openRoom(ROOMS[0]![1], 'failed');
  await room.place('Rug', 1, 2);
  await waitFor(() => expect(sent.some(({ method }) => method === 'PATCH')).toBe(true));
  const first = sent.filter(({ path }) => path.endsWith('/revisions')).at(-1)!;
  serveSaves(async () => new Response('{}', { status: 500 }));
  await room.place('Rug', 2, 2);
  await room.place('Rug', 3, 2);
  fireEvent.click(screen.getByRole('button', { name: 'Play' }));
  await waitFor(() => expect(room.onPlay).toHaveBeenCalledOnce());
  expect(notifyState().toasts.map(({ text }) => text)).toContain('Not saved');

  // The page ends: what it held is gone, the browser keeps the draft, and the game opens the saved scene.
  await act(async () => room.play(true));
  account('someone');
  account('creator');
  const saved = { scene: 'scene-1', rev: Number(first.body.baseRev) + 1, hash: 'saved' };
  const here = { ...ROOMS[0]![1], doc: first.body.doc as SceneDoc, key: 'failed-again', from: saved };
  room.game.sceneHere.mockResolvedValue({ ok: true, here: { ...here, fields: {}, taken: [] } });
  room.game.applyHere.mockClear();
  await act(async () => room.play(false));
  await settle();
  expect(Object.keys(room.game.applyHere.mock.lastCall?.[0].objects ?? {})).toHaveLength(3);
});

it('keeps the pieces for a reload when the room could not be made (issue 5230)', async () => {
  act(() => void window.dispatchEvent(new CustomEvent('ogm:access-state', { detail: { userId: 'creator' } })));
  serveSaves((path) =>
    path.endsWith('/revisions') ? Promise.resolve(new Response('{}', { status: 500 })) : undefined,
  );
  const room = await openRoom(ROOMS[0]![1], 'unmade');
  await room.place('Rug', 1, 2);
  await room.place('Rug', 2, 2);
  fireEvent.click(screen.getByRole('button', { name: 'Play' }));
  await waitFor(() => expect(room.onPlay).toHaveBeenCalledOnce());
  expect(notifyState().toasts.map(({ text }) => text)).toContain('Not saved');
  // The page ends: what it held is gone, and the browser keeps the draft.
  act(() => void window.dispatchEvent(new CustomEvent('ogm:access-state', { detail: { userId: 'someone' } })));
  act(() => void window.dispatchEvent(new CustomEvent('ogm:access-state', { detail: { userId: 'creator' } })));
  await act(async () => room.play(true));
  room.game.sceneHere.mockResolvedValue({ ok: true, here: { ...ROOMS[0]![1], key: 'unmade', fields: {}, taken: [] } });
  room.game.applyHere.mockClear();
  await act(async () => room.play(false));
  await settle();
  expect(Object.keys(room.game.applyHere.mock.calls[0]?.[0].objects ?? {})).toHaveLength(2);
});

it('takes back what the game refuses, and says why', async () => {
  const room = await openRoom(ROOMS[0]![1], 'refused');
  room.game.applyHere.mockRejectedValueOnce(new Error('The door has to stay free'));
  await room.place('Rug', 1, 2);
  expect(screen.getByText('The door has to stay free')).toBeInTheDocument();
  await room.place('Rug', 2, 2);
  expect(room.game.pieces()).toEqual(['2,2']);
});

it('places a card without a picture, as the map does', async () => {
  const room = await openRoom(ROOMS[0]![1], 'block');
  await room.place('Mark', 1, 2);
  expect(room.game.pieces()).toEqual(['1,2']);
  expect(Object.values(room.game.applyHere.mock.lastCall![0].objects)).toMatchObject([
    { asset: 'item:mark', props: { item: 'mark' } },
  ]);
});

it('takes what stands on the floor, and not the floor, before the game has said what is there', async () => {
  const items = [
    { id: 'ground', label: 'Ground', block: { color: '#717b74', height: 0 } },
    { id: 'pillar', label: 'Pillar', block: { color: '#89929a', height: 1.5 } },
  ];
  const category = { ...mapCategory, subcategories: [{ ...mapCategory.subcategories![0]!, items }] } as EditorCategory;
  const ground = (x: number, y: number) => [
    `ground-${x}-${y}`,
    { asset: 'item:ground', layer: 'objects', pose: { x, y }, props: { item: 'ground' } },
  ];
  const cells = Array.from({ length: 25 }, (_, index) => ground(index % 5, Math.floor(index / 5)));
  const floor = {
    ...doc('models-3d', { objects: { kind: 'objects', order: 0 } }),
    objects: Object.fromEntries(cells) as SceneDoc['objects'],
  };
  const room = await openRoom({ ...ROOMS[0]![1], doc: floor }, 'floor', category);
  await room.place('Pillar', 1, 2);
  await room.drag([1, 2], [3, 3]);
  const { objects } = room.game.applyHere.mock.lastCall![0];
  expect(Object.values(objects).filter(({ asset }) => asset === 'item:pillar')).toMatchObject([
    { pose: { x: 3, y: 3 } },
  ]);
  expect(objects).toMatchObject(floor.objects);
});
