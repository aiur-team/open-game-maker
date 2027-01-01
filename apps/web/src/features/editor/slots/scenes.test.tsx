import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { useLocation, useNavigate, type NavigateFunction } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { SceneRefusedError } from '@gm/host';
import type { EditorCategory } from '@ogm/contracts/browser';

const api = vi.hoisted(() => vi.fn());
const pushToast = vi.hoisted(() => vi.fn());
vi.mock('../../../lib/api/client', async (actual) => ({ ...(await actual<object>()), api }));
vi.mock('../../../lib/notify/slice', () => ({ pushToast }));
vi.mock('../../energy/api', () => ({ useEnergy: () => ({ data: undefined }) }));

import { historyOf, record, undo } from '../map/edit';
import type { ListedScene } from '../scenes/scene-api';
import {
  readScene,
  setSceneDeleted,
  setSceneDrawing,
  setSceneSettings,
  sceneWork,
  watchScene,
} from '../scenes/scene-work';
import { renderEditor } from '../shell/shell.testing';
import ScenesPanel from './scenes';

const map: EditorCategory = {
  id: 'map',
  label: 'Map',
  icon: 'map-folded',
  canvas: 'scene',
  subcategories: [
    {
      id: 'scenes',
      label: 'Scenes',
      kind: 'scenes',
      pool: { label: 'Dungeon pool', note: 'Floors 1–9' },
      fields: [
        {
          id: 'type',
          label: 'Type',
          kind: 'choice',
          options: [
            { value: 'room', label: 'Room' },
            { value: 'start', label: 'Start' },
          ],
          default: 'room',
        },
        {
          id: 'theme',
          label: 'Theme',
          kind: 'choice',
          options: [
            { value: 'cave', label: 'Cave' },
            { value: 'crypt', label: 'Crypt' },
          ],
          default: 'cave',
        },
        { id: 'floors', label: 'Floors', kind: 'range', min: 1, max: 9, default: [1, 9] },
        { id: 'chance', label: 'How often', kind: 'slider', min: 0, max: 100, unit: '%', default: 35 },
      ],
    },
  ],
};
const scene = (id: string, more: Partial<ListedScene> = {}): ListedScene => ({
  ...{ id, rev: 1, author: 'kevin', updatedAt: '2026-12-21T10:00:00.000Z', agents: {}, fields: {} },
  ...{ inPool: false, checked: true, ...more },
});
const floor = { id: 'floor', label: 'Floor', asset: 't3:pack/floor' };
const table = { asset: 't3:pack/table', x: 1, y: 1, layer: 'objects' };
const doc = (id: string, objects = {}) => ({
  ...{ schemaVersion: 1 as const, game: 'game', scene: id, packAdapter: 'models-3d', hd2d: {}, objects },
  layers: { objects: { kind: 'objects' as const, order: 0 } },
});

const models = { [floor.asset]: { url: '/floor.glb' } };

/** The scene routes: what is listed, and every request that changes something. */
let listed: ListedScene[];
let sent: { method: string; path: string; json: unknown }[];
let refuse: string | undefined;
const root = '/games/game/editor/scenes';
async function answer(url: string, { method = 'GET', json }: { method?: string; json?: object } = {}) {
  const [id, rest] = url.slice(root.length + 1).split('/');
  if (method !== 'GET') {
    sent.push({ method, path: url.slice(root.length), json });
    if (refuse === method) throw new Error('offline');
  }
  if (rest === 'history')
    return {
      revisions: [
        { rev: 2, author: 'agent:1208', label: 'Torches', createdAt: '2026-12-21T10:00:00.000Z', changes: 3 },
        { rev: 1, author: 'kevin', label: 'New scene', createdAt: '2026-12-21T09:00:00.000Z', changes: 1 },
      ],
    };
  if (rest === 'restore') return { rev: 3 };
  if (method === 'POST') {
    listed = [...listed, scene('scene-9', { name: (json as { name?: string }).name ?? '', checked: false })];
    return { rev: 1, doc: doc('scene-9') };
  }
  if (method === 'PATCH') {
    const { deleted, ...next } = json as { deleted?: boolean };
    const changed = { ...(listed.find((entry) => entry.id === id) ?? scene(id!)), ...next };
    listed = [...listed.filter((entry) => entry.id !== id), ...(deleted ? [] : [changed])];
    return changed;
  }
  const objects = id === 'cave-in' ? { table } : {};
  return id ? { rev: 1, doc: doc(id, objects), author: null, sprites: {}, models } : { scenes: listed };
}

let search: string;
let navigate: NavigateFunction;
function Panel(props: Parameters<typeof ScenesPanel>[0]) {
  search = useLocation().search;
  navigate = useNavigate();
  return <ScenesPanel {...props} />;
}
const play = vi.fn();
const loadScene = vi.fn();
type Options = NonNullable<Parameters<typeof renderEditor>[0]>;
function renderScenes({ open, state, ...more }: Options & { open?: string; state?: object } = {}) {
  return renderEditor({
    categories: [map],
    slots: { scenes: Panel },
    manifest: { dimension: '3d' } as Options['manifest'],
    frame: { loadScene, state: () => ({ sceneLoading: true, sceneTry: true, ...state }) } as never,
    editorSearch: open === undefined ? '' : `scene=${open}`,
    bar: { onPlay: play },
    ...more,
  });
}
const album = (name: string) => screen.findByRole('region', { name });
const button = (name: string | RegExp) => screen.getByRole('button', { name });
const press = async (name: string | RegExp) => fireEvent.click(await screen.findByRole('button', { name }));

beforeEach(() => {
  localStorage.clear();
  listed = [
    scene('crypt-hall', {
      name: 'Crypt hall',
      inPool: true,
      fields: { type: 'room', theme: 'crypt', floors: [2, 3], chance: 60 },
    }),
    scene('goblin-cave', { inPool: true, checked: false, updatedAt: '2026-12-20T10:00:00.000Z' }),
    scene('well', { name: 'Well', inPool: true, refused: 'door not connected' }),
    scene('attic', { name: 'Attic', updatedAt: '2026-12-22T10:00:00.000Z' }),
  ];
  sent = [];
  refuse = undefined;
  api.mockImplementation(answer);
  loadScene.mockResolvedValue(undefined);
});
afterEach(() => {
  cleanup();
  setSceneDeleted('game', 'attic', undefined);
  vi.resetAllMocks();
  vi.unstubAllGlobals();
});

describe('the list', () => {
  it('shows what plays in the pool, and why anything else does not', async () => {
    renderScenes();
    const pool = within(await album('Dungeon pool'));
    expect(await pool.findByRole('button', { name: /^Crypt hall/u })).toHaveTextContent('Crypt · floors 2–3 · 60%');
    expect(pool.getByRole('button', { name: /^Goblin cave/u })).toHaveTextContent('Not checked yet');
    expect(pool.getByText('Floors 1–9')).toBeVisible();
    expect(pool.queryByText('Well')).toBeNull();

    const drafts = within(await album('Draft scenes'));
    const rows = drafts.getAllByRole('button', { name: /Draft(?!.*draft$)/u });
    expect(rows.map((row) => row.textContent)).toEqual(['AtticDraft', 'WellDraft: door not connected']);
  });

  it('marks a new scene of an agent until a creator puts it in the pool or changes it', async () => {
    const made = { ticket: '1208', author: 'agent:1208' };
    listed = [
      scene('bridge', { name: 'Bridge', ...made }),
      scene('tower', { name: 'Tower', ...made, author: 'creator' }),
      scene('gate', { name: 'Gate', ...made, inPool: true, refused: 'no doorway' }),
      scene('hall', { name: 'Hall', ...made, inPool: true }),
      scene('attic', { name: 'Attic', author: 'agent:1208' }),
    ];
    renderScenes();
    const note = async (name: string) =>
      (await screen.findByRole('button', { name: new RegExp(`^${name}`, 'u') })).textContent;
    expect(await note('Bridge')).toBe('BridgeDraft: from an agent');
    expect(await note('Tower')).toBe('TowerDraft');
    expect(await note('Gate')).toBe('GateDraft: no doorway');
    expect(await note('Hall')).not.toContain('agent');
    expect(await note('Attic')).toBe('AtticDraft');
  });

  it('drops what the game refused once the canvas has gone on, until the game has seen it', async () => {
    listed = [scene('cave-in', { name: 'Cave-in', refused: 'no doorway' })];
    await readScene('game', 'cave-in');
    renderScenes({ open: 'cave-in' });
    const row = await screen.findByRole('button', { name: /^Cave-in/u });
    expect(row).toHaveTextContent('Draft: no doorway');

    const { drawing } = sceneWork('game', 'cave-in');
    const drawn = record(drawing!.history, { ...drawing!.history.present, bounds: { width: 8, height: 8 } });
    act(() => setSceneDrawing('game', 'cave-in', { ...drawing!, history: drawn }));
    expect(row).toHaveTextContent('Draft: not checked yet');
    expect(document.querySelector('.scene-refused')).toBeNull();

    /* Saved, but the list still has the answer about the revision before. */
    act(() => setSceneDrawing('game', 'cave-in', { ...drawing!, rev: 2, saved: drawn.present, history: drawn }));
    expect(row).toHaveTextContent('Draft: not checked yet');

    act(() => setSceneDrawing('game', 'cave-in', drawing!));
    expect(row).toHaveTextContent('Draft: no doorway');
  });

  it('opens a scene, without the revision or scenario another one was opened at', async () => {
    renderScenes({ open: 'attic' });
    expect(await screen.findByRole('button', { name: /^Attic/u })).toHaveAttribute('aria-current', 'true');
    act(() => void navigate('?mode=edit&v=b_side&scene=attic&rev=3&scenario=boss'));
    await press(/^Crypt hall/u);
    expect(search).toBe('?mode=edit&v=b_side&scene=crypt-hall');
  });

  it('reads the open scene again when its row is pressed', async () => {
    const onHead = vi.fn();
    const stop = watchScene('game', 'attic', { onHead, onSaving: vi.fn() });
    renderScenes({ open: 'attic' });
    await press(/^Attic/u);
    await waitFor(() => expect(onHead).toHaveBeenCalledWith({ rev: 1, doc: doc('attic') }));
    stop();
  });

  /* The boards have no scenarios, so they stand after History and Try it, where the boards end. */
  it('starts the scenarios of the running build that no scene shows, after everything else', async () => {
    renderScenes({
      open: 'attic',
      manifest: { dimension: '3d', scenarios: ['attic', 'boss/king'] } as Options['manifest'],
    });
    const scenarios = await album('Scenarios');
    const tryIt = await screen.findByRole('button', { name: 'Try it' });
    expect(tryIt.compareDocumentPosition(scenarios)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    const rows = within(scenarios).getAllByRole('button');
    expect(rows.map((row) => row.textContent)).toEqual(['Boss king']);
    fireEvent.click(rows[0]!);
    expect(search).toBe('?mode=edit&v=b_side&scenario=boss%2Fking');
  });

  it('offers the asset search in the header, as on the boards', async () => {
    renderScenes();
    expect(await screen.findByRole('button', { name: 'Search assets' })).toBeVisible();
  });

  it('says when it could not be read, and makes no scene meanwhile', async () => {
    api.mockRejectedValue(new Error('offline'));
    renderScenes();
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not read the scenes');
    expect(button('New scene')).toBeDisabled();
  });
});

describe('one draw from the pool', () => {
  const plan = (label: string) => ({
    label,
    rows: ['..#', '#..'],
    scenes: [
      { id: 'crypt-hall', cells: [{ x: 1, y: 0 }] },
      { id: 'gone', cells: [{ x: 0, y: 0 }] },
    ],
    gaps: ['No room for floors 7–9'],
  });
  const withPool = (rollPool: unknown) =>
    renderScenes({
      frame: { rollPool, supports: (name: string) => name === 'pool', state: () => ({ sceneLoading: true }) } as never,
    });

  it('shows the newest draw, and its cells are a way to the scene', async () => {
    const answers: ((roll: object) => void)[] = [];
    withPool(() => new Promise((resolve) => answers.push(resolve)));
    await press('Roll');
    await press('Roll');
    await act(async () => answers[1]!(plan('Floor 3')));
    await act(async () => answers[0]!(plan('Floor 8')));
    /* A scene the list does not show in the pool is none of the creator's here. */
    const picture = screen.getByRole('img', { name: 'Floor 3: Crypt hall' });
    expect(screen.getByText('No room for floors 7–9')).toBeVisible();
    fireEvent.click(picture.querySelector('.part')!);
    expect(search).toContain('scene=crypt-hall');
  });

  it('names the scenes of a draw without a plan', async () => {
    withPool(async () => ({ label: 'Order of levels', scenes: [{ id: 'crypt-hall' }] }));
    await press('Roll');
    expect(await screen.findByText('Order of levels: Crypt hall')).toBeVisible();
  });

  it('has no button in a build that cannot draw', async () => {
    renderScenes();
    await album('Dungeon pool');
    expect(screen.queryByRole('button', { name: 'Roll' })).toBeNull();
  });
});

describe('a new scene', () => {
  it('opens as an unnamed draft whose name is saved when the creator is done typing', async () => {
    listed = [];
    const view = renderScenes();
    await waitFor(() => expect(button('New scene')).toBeEnabled());
    await press('New scene');
    await waitFor(() => expect(search).toBe('?mode=edit&v=b_side&scene=scene-9'));
    view.update({ editorSearch: 'scene=scene-9' });
    const input = await screen.findByRole('textbox', { name: 'Scene name' });
    expect(input).toHaveFocus();
    expect(screen.queryByRole('button', { name: 'Try it' })).toBeNull();

    fireEvent.change(input, { target: { value: ' Mine shaft ' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(await screen.findByRole('button', { name: /^Mine shaft/u })).toHaveTextContent('Draft');
    expect(sent.at(-1)).toEqual({ method: 'PATCH', path: '/scene-9', json: { name: 'Mine shaft' } });
    expect(screen.queryByRole('textbox', { name: 'Scene name' })).toBeNull();
  });

  /* A game without `starts` never gets here: its plus makes the scene at once, as the test above shows. */
  it('can be a copy of the open one', async () => {
    renderScenes({ open: 'crypt-hall' });
    await press('Duplicate Crypt hall');
    await waitFor(() => expect(search).toBe('?mode=edit&v=b_side&scene=scene-9'));
    expect(sent).toEqual([{ method: 'POST', path: '', json: { from: 'crypt-hall', name: 'Crypt hall copy' } }]);
  });

  /* V2SceneNew.dc.html: an empty picture and a plain "Draft"; the game's reason comes once it should play. */
  it('is a plain draft with an empty picture until something is on it or it should be in the pool', async () => {
    listed = [scene('scene-9', { name: 'Mine shaft', refused: 'empty' })];
    await readScene('game', 'scene-9');
    renderScenes({ open: 'scene-9' });
    const row = await screen.findByRole('button', { name: /^Mine shaft/u });
    const picture = () => row.closest('.ab-track')!.querySelector('.ab-art')!;
    expect(row.querySelector('.ab-tsub')!.textContent).toBe('Draft');
    expect(picture()).toBeEmptyDOMElement();
    expect(document.querySelector('.scene-refused')).toBeNull();

    const { drawing } = sceneWork('game', 'scene-9');
    const drawn = record(drawing!.history, doc('scene-9', { table }));
    act(() => setSceneDrawing('game', 'scene-9', { ...drawing!, saved: drawn.present, history: drawn }));
    expect(row.querySelector('.ab-tsub')!.textContent).toBe('Draft: empty');
    act(() => setSceneDrawing('game', 'scene-9', drawing!));

    cleanup();
    listed = [scene('scene-9', { name: 'Mine shaft', refused: 'empty', inPool: true })];
    renderScenes({ open: 'scene-9' });
    expect(await screen.findByRole('button', { name: /^Mine shaft/u })).toHaveTextContent('Draft: empty');
  });

  /* The list doesn't say what is on a scene, so a refused one that wasn't opened here is read. */
  it('is one too on a page that has not opened it yet', async () => {
    listed = [scene('shaft', { refused: 'empty' }), scene('cave-in', { refused: 'no doorway' })];
    renderScenes();
    await waitFor(() => expect(button(/^Shaft/u).textContent).toBe('ShaftDraft'));
    expect(button(/^Cave in/u).textContent).toBe('Cave inDraft: no doorway');
  });

  it('is told apart from one that could not be made', async () => {
    refuse = 'POST';
    renderScenes();
    await waitFor(() => expect(button('New scene')).toBeEnabled());
    await press('New scene');
    await waitFor(() => expect(pushToast).toHaveBeenCalledWith('Scene not created'));
    expect(search).toBe('?mode=edit&v=b_side');
  });

  it('is only for a 3D game whose build opens scenes, outside a room', async () => {
    renderScenes({ state: { sceneLoading: undefined } });
    await screen.findByRole('button', { name: /^Attic/u });
    expect(screen.queryByRole('button', { name: 'New scene' })).toBeNull();
    cleanup();
    renderScenes({ manifest: { dimension: '2d' } as Options['manifest'] });
    await screen.findByRole('button', { name: /^Attic/u });
    expect(screen.queryByRole('button', { name: 'New scene' })).toBeNull();
    cleanup();
    renderScenes({ editorSearch: 'room=ABCD' });
    await screen.findByRole('button', { name: /^Attic/u });
    expect(screen.queryByRole('button', { name: 'New scene' })).toBeNull();
  });
});

describe('a new scene from a shape', () => {
  it('starts from a shape the game declares, as one step that Undo takes back', async () => {
    const [chip] = map.subcategories;
    const starts = {
      tiles: { '#': 'floor' },
      fields: { type: 'start' },
      shapes: [{ id: 'temple', label: 'Temple', rows: ['.###.', '.###.', '#####', '#####'] }],
    };
    const pieces = { id: 'pieces', label: 'Pieces', kind: 'assets', items: [floor] };
    renderScenes({ categories: [{ ...map, subcategories: [{ ...chip, starts }, pieces] }] as never });
    await waitFor(() => expect(button('New scene')).toBeEnabled());
    await press('New scene');
    expect(button('New scene')).toHaveAttribute('aria-expanded', 'true');
    expect(sent, 'nothing is made before one is picked').toEqual([]);

    fireEvent.change(screen.getByRole('textbox', { name: 'Scene name' }), { target: { value: 'Old temple' } });
    await press('Temple');
    await waitFor(() => expect(search).toContain('scene=scene-9'));
    expect(sent[0]).toEqual({ method: 'POST', path: '', json: { name: 'Old temple' } });
    const { drawing, settings } = sceneWork('game', 'scene-9');
    expect(Object.keys(drawing!.history.present.objects)).toHaveLength(16);
    expect(drawing!.history.past).toHaveLength(1);
    expect(Object.keys(undo(drawing!.history).present.objects)).toEqual([]);
    expect(settings).toEqual({ fields: { type: 'start' } });
    expect(screen.queryByRole('group', { name: 'Start with' })).toBeNull();

    /* The next test has a scene with this id too. */
    act(() => {
      setSceneDrawing('game', 'scene-9', { ...drawing!, history: historyOf(drawing!.saved) });
      setSceneSettings('game', 'scene-9', undefined);
    });
  });
});

describe('taking a scene away', () => {
  it('takes a pooled scene out of the pool and keeps it as a draft', async () => {
    renderScenes();
    await press('Remove Crypt hall from the pool');
    expect(await within(await album('Draft scenes')).findByRole('button', { name: /^Crypt hall/u })).toBeVisible();
    expect(sent).toEqual([{ method: 'PATCH', path: '/crypt-hall', json: { inPool: false } }]);
  });

  it('deletes a draft, brings it back, and opens another scene in place of an open one', async () => {
    renderScenes({ open: 'attic' });
    await press('Delete Attic draft');
    await screen.findByText('Deleted');
    await waitFor(() => expect(search).toBe('?mode=edit&v=b_side&scene=crypt-hall'));
    expect(screen.queryByRole('button', { name: /^Attic/u })).toBeNull();
    await press('Bring Attic back');
    expect(await screen.findByRole('button', { name: /^Attic/u })).toBeVisible();
    expect(sent.map(({ json }) => json)).toEqual([{ deleted: true }, { deleted: false }]);
  });

  it('closes the map with the last scene', async () => {
    listed = [scene('attic', { name: 'Attic' })];
    renderScenes({ open: 'attic' });
    await screen.findByRole('button', { name: /^Attic/u });
    act(() => void navigate('?mode=edit&v=b_side&scene=attic'));
    await press('Delete Attic draft');
    await screen.findByText('Deleted');
    await waitFor(() => expect(search).toBe('?mode=edit&v=b_side'));
  });

  it('changes nothing when the choice could not be saved', async () => {
    refuse = 'PATCH';
    renderScenes();
    await press('Delete Attic draft');
    await waitFor(() => expect(pushToast).toHaveBeenCalledWith('Not saved'));
    expect(button(/^Attic/u)).toBeVisible();
  });
});

describe('the history', () => {
  it('shows who changed the scene, and goes back to an older revision', async () => {
    renderScenes({ open: 'attic' });
    await press('History');
    const history = within(await album('Attic'));
    await history.findByText('Revision 2');
    expect(history.getByText(/^Torches · /u)).toBeVisible();
    expect(history.queryByRole('button', { name: 'Go back to revision 2' })).toBeNull();
    fireEvent.click(history.getByRole('button', { name: 'Go back to revision 1' }));
    await waitFor(() => expect(sent).toEqual([{ method: 'POST', path: '/attic/restore', json: { rev: 1 } }]));

    fireEvent.click(within(screen.getByRole('navigation', { name: 'Breadcrumbs' })).getByText('Attic'));
    expect(await album('Draft scenes')).toBeVisible();
  });
});

describe('Try it', () => {
  beforeEach(async () => void (await readScene('game', 'crypt-hall')));

  it('starts a run with the scene as it is drawn now, and its values', async () => {
    const { drawing } = sceneWork('game', 'crypt-hall');
    const drawn = { ...doc('crypt-hall'), bounds: { width: 4, height: 4 } };
    setSceneDrawing('game', 'crypt-hall', { ...drawing!, history: { ...drawing!.history, present: drawn } });
    renderScenes({ open: 'crypt-hall' });
    await press('Try it');
    await waitFor(() => expect(play).toHaveBeenCalledOnce());
    const { fields } = listed[0]!;
    expect(loadScene).toHaveBeenCalledExactlyOnceWith({ rev: 1, doc: drawn, fields, try: true });
  });

  it('stays in the editor and says why when the game refuses the scene', async () => {
    const onHead = vi.fn();
    const stop = watchScene('game', 'crypt-hall', { onHead, onSaving: vi.fn() });
    renderScenes({ open: 'crypt-hall' });
    loadScene.mockResolvedValueOnce('no doorway');
    await press('Try it');
    await waitFor(() => expect(pushToast).toHaveBeenLastCalledWith('Crypt hall: no doorway'));
    expect(onHead).toHaveBeenCalledOnce();
    loadScene.mockRejectedValueOnce(new SceneRefusedError('TypeError: x is undefined'));
    await waitFor(() => expect(button('Try it')).toBeEnabled());
    await press('Try it');
    await waitFor(() => expect(pushToast).toHaveBeenLastCalledWith("Crypt hall: the game can't open it"));
    expect(play).not.toHaveBeenCalled();
    stop();
  });

  it('is only there for a build that can do it', async () => {
    renderScenes({ open: 'crypt-hall', state: { sceneTry: undefined } });
    expect(await screen.findByRole('button', { name: 'History' })).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Try it' })).toBeNull();
  });
});
