import { act, cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { EditorCategory, Entity, GameManifest } from '@ogm/contracts/browser';

import { useCanvasView } from '../canvas-view';
import type { EditorIntent } from '../transactions';
import { asset, openEditor, stubAssets } from './place.testing';

vi.mock('../../energy/api', () => ({ useEnergy: () => ({ data: undefined }) }));
vi.mock('../../../lib/api/session', () => ({
  useSession: () => ({ data: { user: { id: 'creator' } }, isPending: false }),
}));

const TORCH = 't1:dungeon/torch@1';
const categories: EditorCategory[] = [
  {
    id: 'map',
    label: 'Map',
    icon: 'map-folded',
    canvas: 'level',
    subcategories: [
      {
        id: 'dressing',
        label: 'Dressing',
        kind: 'assets',
        brush: true,
        items: [{ id: 'crate', label: 'Crate', asset: 't1:dungeon/crate@1' }],
        catalogue: { path: ['visual', 'lowpoly'] },
      },
      { id: 'traps', label: 'Traps', kind: 'assets', items: [{ id: 'spikes', label: 'Spikes' }] },
    ],
  },
  {
    id: 'sound',
    label: 'Sound',
    icon: 'music-note',
    subcategories: [{ id: 'mix', label: 'Mix', kind: 'controls', controls: [] }],
  },
];
const manifest = {
  view: 'iso',
  dimension: '3d',
  presentation: { orientation: 'any', minLogical: { w: 320, h: 180 }, fit: 'responsive' },
} as unknown as GameManifest;

beforeEach(() => {
  localStorage.clear();
  stubAssets({ assets: [asset(TORCH, 'Torch')], approved: [TORCH] });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  useCanvasView.setState({ places: new Map() });
});

const button = (name: string) => screen.getByRole('button', { name });
const ghost = () => document.querySelector<HTMLElement>('.gst');

/** The level of a game whose camera can say where a point is, unless `sees` is off. What is sent to it is kept at once. */
function openLevel({ sees = true, ...props }: Parameters<typeof openEditor>[0] & { sees?: boolean } = {}) {
  const editor = openEditor({
    categories,
    project: vi.fn(async (): Promise<[number, number, number]> => [2.4, 0, 3.1]),
    manifest: { ...manifest, capabilities: sees ? ['editor.project'] : [] } as GameManifest,
    ...props,
  });
  const submit = vi.fn(async ({ doc }: EditorIntent) => editor.sessionStore.setState({ doc }));
  act(() => editor.sessionStore.setState({ submit }));
  const things = (): Entity[] => Object.values(editor.sessionStore.getState().doc.entities);
  return { ...editor, submit, things };
}
/** Picks a card and taps the middle of the upper half of the picture. */
const tap = (name: string) => {
  fireEvent.click(button(name));
  fireEvent.click(screen.getByRole('application', { name: `Place ${name}` }), { clientX: 200, clientY: 244 });
};

describe('a card on the level', () => {
  it('is a new thing in the design, where the game says the tap is, and the one selected thing', async () => {
    const editor = openLevel();
    tap('Crate');
    await waitFor(() => expect(editor.things()).toHaveLength(1));
    const [crate] = editor.things();
    // On the grid that things are moved on.
    const pose = { position: [2, 0, 3] };
    expect(crate).toEqual({ id: crate!.id, prefab: 'crate', level: 'iso', origin: 'creator', props: { pose } });
    expect(editor.submit).toHaveBeenCalledTimes(1);
    expect(editor.submit.mock.calls[0]![0].label).toBe('Placed crate');
    expect(editor.project).toHaveBeenLastCalledWith(0.5, 0.25, 'crate');
    expect(editor.validatePlacement).toHaveBeenLastCalledWith('crate', pose);
    expect(editor.sessionStore.getState().selection).toEqual([crate!.id]);
    expect(editor.frame.select).toHaveBeenLastCalledWith([crate!.id]);
    expect(button('Crate')).toHaveAttribute('aria-pressed', 'false');
    expect(editor.arena()).toMatchObject({ active: false, layout: [] });
  });

  it('is scenery when it is an approved asset', async () => {
    const editor = openLevel();
    await screen.findByRole('button', { name: 'Torch' });
    tap('Torch');
    await waitFor(() => expect(editor.things()).toMatchObject([{ prefab: `scenery:${TORCH}`, level: 'main' }]));
  });

  it('stands on the picture’s own plane in a game that cannot say where a point is', async () => {
    const editor = openLevel({ sees: false });
    tap('Crate');
    await waitFor(() => expect(editor.things()).toHaveLength(1));
    expect(editor.things()[0]!.props.pose).toEqual({ position: [160, 0, 45] });
    expect(editor.project).not.toHaveBeenCalled();
  });

  it.each([
    ['the game has no floor', { project: vi.fn(async () => null) }],
    ['the game cannot say', { project: vi.fn(() => Promise.reject(new Error('gone'))) }],
    ['the game refuses it', { validatePlacement: vi.fn(async () => ({ ok: false as const, reason: 'a wall' })) }],
  ])('stays in hand over a red spot where %s', async (_why, answers) => {
    const editor = openLevel(answers);
    tap('Crate');
    await waitFor(() => expect(ghost()).toHaveAttribute('data-refused'));
    expect(editor.submit).not.toHaveBeenCalled();
    expect(editor.sessionStore.getState().selection).toEqual([]);
    expect(button('Crate')).toHaveAttribute('aria-pressed', 'true');
    /* This game has no scenes to open. */
    expect(screen.queryByText('Open a scene first.')).toBeNull();
  });

  it.each([
    ['for someone who can only look', { session: { readOnly: true } }],
    ['while the game cannot be changed', { placementDisabledReason: 'Sign in to edit.' }],
  ])('cannot be picked %s', (_when, props) => {
    openLevel(props);
    expect(button('Crate')).toBeDisabled();
  });

  it('rests while the game runs', () => {
    const editor = openLevel();
    const surface = () => screen.queryByRole('application', { name: 'Place Crate' });
    fireEvent.click(button('Crate'));
    expect(surface()).toBeInTheDocument();
    editor.play(true);
    expect(surface()).toBeNull();
    editor.play(false);
    expect(surface()).toBeInTheDocument();
  });

  it('is put down when the creator goes to other cards or another category', () => {
    const editor = openLevel();
    fireEvent.click(button('Crate'));
    fireEvent.click(button('Traps'));
    fireEvent.click(button('Dressing'));
    expect(button('Crate')).toHaveAttribute('aria-pressed', 'false');
    fireEvent.click(button('Crate'));
    fireEvent.click(button('Sound'));
    fireEvent.click(button('Map'));
    expect(button('Crate')).toHaveAttribute('aria-pressed', 'false');
    expect(editor.submit).not.toHaveBeenCalled();
  });

  it('stays on the level when the scene in the address does not open as a map', async () => {
    stubAssets({ failing: ['/editor/scenes/gone'] });
    const editor = openLevel({ scene: 'gone' });
    tap('Crate');
    await waitFor(() => expect(editor.things()).toHaveLength(1));
  });

  it('has nothing to paint', () => {
    openLevel();
    expect(button('Brush')).toBeDisabled();
  });
});

describe('a placed thing', () => {
  const message = () => document.querySelector('.ev-canvas .ent .hdl.msg');
  const attached = async (name: string) => {
    const onAttachAssets = vi.fn();
    const editor = openLevel({ onAttachAssets });
    await screen.findByRole('button', { name: 'Torch' });
    tap(name);
    await waitFor(() => expect(editor.things()).toHaveLength(1));
    act(() => useCanvasView.setState({ places: new Map([[editor.things()[0]!.id, { x: 0.5, y: 0.25 }]]) }));
    await waitFor(() => expect(message()).not.toBeNull());
    fireEvent.click(message()!);
    return onAttachAssets.mock.lastCall![0] as unknown;
  };

  it('goes to the chat as the game’s own item, or as its approved asset', async () => {
    expect(await attached('Crate')).toEqual([{ id: 'map/dressing/crate', name: 'Crate' }]);
    cleanup();
    expect(await attached('Torch')).toEqual([expect.objectContaining({ id: TORCH, name: 'Torch' })]);
  });
});

describe('a card on the level of a game with scenes', () => {
  it('says that a scene comes first where the game takes nothing itself, and opens the scenes', async () => {
    const [map] = categories as [EditorCategory];
    const pool = { label: 'Dungeon pool' };
    const scenes = { id: 'scenes', label: 'Scenes', kind: 'scenes' as const, pool };
    openLevel({
      categories: [{ ...map, subcategories: [...map.subcategories, scenes] }],
      validatePlacement: vi.fn(async () => ({ ok: false as const, reason: 'Choose a goblin.' })),
    });
    const notice = () => screen.queryByText('Open a scene first.');
    fireEvent.click(button('Crate'));
    fireEvent.pointerMove(screen.getByRole('application'), { pointerType: 'mouse', clientX: 200, clientY: 244 });
    await waitFor(() => expect(ghost()).toHaveAttribute('data-refused'));
    expect(notice()).toBeNull();

    fireEvent.click(screen.getByRole('application'), { clientX: 200, clientY: 244 });
    await waitFor(() => expect(notice()).toBeVisible());
    fireEvent.click(button('Open scenes'));
    expect(screen.getByRole('button', { name: 'Scenes', pressed: true })).toBeVisible();
    expect(notice()).toBeNull();
  });
});

describe('a card dragged over the level of a game that draws it', () => {
  it('asks the game about the spot as the drop will: snapped, and checked', async () => {
    const holdThing = vi.fn(async () => ({ drawn: true, position: [2, 0, 3] as [number, number, number], ok: false }));
    const editor = openLevel({ holds: { holdThing, releaseThing: vi.fn() } });
    fireEvent.pointerDown(button('Crate'), { pointerId: 1, pointerType: 'mouse', isPrimary: true, button: 0 });
    fireEvent.pointerMove(window, { pointerId: 1, clientX: 200, clientY: 244 });
    await waitFor(() =>
      expect(holdThing).toHaveBeenLastCalledWith(expect.objectContaining({ prefab: 'crate', check: true, grid: 1 })),
    );
    await waitFor(() => expect(ghost()).toHaveAttribute('data-refused'));
    expect(editor.project).not.toHaveBeenCalled();
    expect(editor.validatePlacement).not.toHaveBeenCalled();
    expect(editor.things()).toEqual([]);
  });
});
