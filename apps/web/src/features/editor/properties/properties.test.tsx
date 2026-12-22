import { act, fireEvent, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { ArenaPlacement, ControlDecl, EditorCategory, EditorCommand, EditorField } from '@ogm/contracts/browser';

import type { ArenaControls } from '../arena';
import { useEditorShell } from '../shell';
import { renderEditor } from '../shell/shell.testing';
import Properties from '../slots/properties';

vi.mock('../EditorAssetPicker', () => ({
  useEditorAssets: () => ({ data: undefined }),
  EditorAssetPicker: ({ onSwap, onUndo }: { onSwap(pick: unknown): void; onUndo(): void }) => (
    <>
      <button onClick={() => onSwap({ id: 'pack/slam', clip: 'Slam' })}>Use Slam</button>
      <button onClick={onUndo}>Undo pick</button>
    </>
  ),
}));

const fields = [
  { id: 'level', label: 'Enemy level', kind: 'slider', min: 1, max: 5, default: 1 },
  { id: 'patrol', label: 'Patrol', kind: 'toggle', default: false },
  { id: 'attack', label: 'Attack', kind: 'asset', assetKind: 'animation' },
] as unknown as EditorField[];
const categories: EditorCategory[] = [
  {
    id: 'arena',
    label: 'Arena',
    icon: 'swords-crossed',
    canvas: 'arena',
    subcategories: [
      { id: 'monsters', label: 'Monsters', kind: 'assets', fields, items: [{ id: 'brute', label: 'Brute' }] },
    ],
  },
];

/** What the Edit tool will do: open the properties of a thing (its-everdred/open-game-maker#3015). */
function Open() {
  const { openProperties } = useEditorShell();
  return (
    <button onClick={() => openProperties({ id: 'one', label: 'Goblin Brute' })} data-testid="open">
      Open
    </button>
  );
}
const slots = { properties: Properties, assets: Open };
const show = () => fireEvent.click(screen.getByTestId('open'));
const closed = () => {
  expect(screen.queryByLabelText('Position X')).toBeNull();
  expect(screen.queryByText('Goblin Brute')).toBeNull();
};
const type = (name: string, value: string) => {
  const box = screen.getByLabelText(name);
  fireEvent.change(box, { target: { value } });
  fireEvent.blur(box);
};

afterEach(() => vi.unstubAllGlobals());

const data = { level: 3, hp: 9 };
const placement: ArenaPlacement = { id: 'one', enemy: 'brute', position: [3, 0, 2], data };

describe('a thing placed in the arena', () => {
  const place = (arena: Partial<ArenaControls> = {}, props: Parameters<typeof renderEditor>[0] = {}) => {
    const controls = {
      ...{ active: true, layout: [placement], playing: false, pending: 0, available: true, recoveryRequired: false },
      ...{ update: vi.fn(), remove: vi.fn(), select: vi.fn(), close: vi.fn(), ...arena },
    } as unknown as ArenaControls;
    const editor = renderEditor({ categories, arena: controls, slots, ...props });
    show();
    return { ...editor, controls };
  };

  it('moves on the axes its game has', () => {
    const { controls } = place({}, { manifest: { dimension: '3d' } as never });
    type('Position Z', '4.5');
    expect(controls.update).toHaveBeenCalledWith('one', { position: [3, 0, 4.5] });
    type('Position X', '');
    type('Position X', '3.0');
    expect(controls.update).toHaveBeenCalledTimes(1);
  });

  it('has no depth in a flat game', () => {
    place({}, { manifest: { dimension: '2d' } as never });
    expect(screen.getByLabelText('Position Y')).toBeVisible();
    expect(screen.queryByLabelText('Position Z')).toBeNull();
  });

  it('changes a field, and keeps what the game stored besides', () => {
    const { controls } = place();
    expect(screen.getByRole<HTMLInputElement>('slider', { name: 'Enemy level' }).value).toBe('3');
    fireEvent.click(screen.getByRole('switch', { name: 'Patrol' }));
    expect(controls.update).toHaveBeenCalledWith('one', { data: { level: 3, hp: 9, patrol: true } });
  });

  it('is changed once by a drag of a slider, with the value it is let go at', () => {
    const { controls } = place();
    const level = screen.getByRole<HTMLInputElement>('slider', { name: 'Enemy level' });
    fireEvent.pointerDown(level);
    fireEvent.change(level, { target: { value: '4' } });
    fireEvent.change(level, { target: { value: '5' } });
    expect(level.value).toBe('5');
    expect(controls.update).not.toHaveBeenCalled();
    fireEvent.pointerUp(level);
    expect(vi.mocked(controls.update).mock.calls).toEqual([['one', { data: { level: 5, hp: 9, patrol: false } }]]);
  });

  it('has the fields of its chip when it is an approved asset, which has no card of its own', () => {
    place({ layout: [{ ...placement, enemy: 'monsters', asset: 'pack/orc' }] });
    expect(screen.getByRole<HTMLInputElement>('slider', { name: 'Enemy level' }).value).toBe('3');
  });

  it('swaps its animation from the catalogue, and takes the swap away', async () => {
    const attack = { id: 'pack/old', clip: 'Swing' };
    const { controls } = place({ layout: [{ ...placement, data: { ...data, attack } }] });
    fireEvent.click(screen.getByRole('button', { name: 'Attack: Swing' }));
    fireEvent.click(screen.getByText('Use Slam'));
    expect(controls.update).toHaveBeenLastCalledWith('one', {
      data: { level: 3, hp: 9, patrol: false, attack: { id: 'pack/slam', clip: 'Slam' } },
    });
    fireEvent.click(await screen.findByRole('button', { name: 'Attack: Swing' }));
    fireEvent.click(screen.getByText('Undo pick'));
    expect(vi.mocked(controls.update).mock.lastCall).toStrictEqual([
      'one',
      { data: { level: 3, hp: 9, patrol: false } },
    ]);
  });

  it('is removed, or closed, with the two buttons', () => {
    const { controls } = place();
    fireEvent.click(screen.getByRole('button', { name: 'Done' }));
    closed();
    expect(controls.remove).not.toHaveBeenCalled();
    show();
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
    expect(controls.remove).toHaveBeenCalledWith('one');
    closed();
  });

  it('has only its rows on desktop', () => {
    place({}, { size: 'desktop' });
    expect(screen.getByLabelText('Position X')).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Done' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Delete' })).toBeNull();
  });

  it('closes when the thing is gone', () => {
    const { controls, update } = place();
    update({ arena: { ...controls, layout: [] } });
    closed();
  });

  it('waits while the arena cannot take a change', () => {
    place({ recoveryRequired: true });
    expect(screen.getByLabelText('Position X')).toBeDisabled();
    expect(screen.getByRole('switch', { name: 'Patrol' })).toBeDisabled();
  });
});

describe('a thing in the design', () => {
  const health = {
    ...{ id: 'foe.health', label: 'Health', scope: 'instance', path: '/props/health', default: 5 },
    widget: { kind: 'slider', min: 1, max: 9 },
  } as unknown as ControlDecl;
  const attack = {
    ...{ id: 'foe.attack', label: 'Attack', scope: 'instance', path: '/props/attack', default: { id: 'original' } },
    widget: { kind: 'asset', assetKind: 'animation' },
  } as unknown as ControlDecl;
  const world = { ...health, id: 'foe.world', label: 'World', scope: 'global' } as ControlDecl;
  const one = { id: 'one', prefab: 'brute', props: { pose: { position: [1, 2, 3], rotationY: 90 }, 'foe.health': 4 } };
  const open = (gizmos: string[], props: Parameters<typeof renderEditor>[0] = {}) => {
    const doc = { schemaVersion: 1, globals: {}, entities: { one } } as never;
    const manifest = { dimension: '3d', gizmos: { brute: gizmos }, controls: [world, health, attack] } as never;
    const editor = renderEditor({ categories, manifest, slots, session: { doc }, ...props });
    show();
    return { ...editor, submit: vi.mocked(editor.sessionStore.getState().submit) };
  };

  it('moves and turns in the ways its game lets it', () => {
    const { submit } = open(['translate', 'rotateYaw']);
    expect(screen.queryByLabelText('Position Y')).toBeNull();
    type('Position Z', '7');
    const pose = (call: number) => submit.mock.calls[call]?.[0].doc.entities.one?.props.pose;
    expect(pose(0)).toEqual({ position: [1, 2, 7], rotationY: 90 });
    const facing = screen.getByRole<HTMLInputElement>('slider', { name: 'Facing' });
    expect(facing.value).toBe('90');
    fireEvent.change(facing, { target: { value: '180' } });
    fireEvent.blur(facing);
    expect(pose(1)).toEqual({ position: [1, 2, 3], rotationY: 180 });
    expect(submit).toHaveBeenCalledTimes(2);
  });

  it('draws no place or facing its game does not let it change', () => {
    open([]);
    expect(screen.queryByText('Position')).toBeNull();
    expect(screen.queryByText('Facing')).toBeNull();
  });

  it('changes the settings of that thing, and no others', () => {
    const onCommand = vi.fn<(command: EditorCommand) => void>();
    open([], { onCommand });
    expect(screen.queryByText('World')).toBeNull();
    const slider = screen.getByRole<HTMLInputElement>('slider', { name: 'Health' });
    expect(slider.value).toBe('4');
    fireEvent.change(slider, { target: { value: '6' } });
    fireEvent.blur(slider);
    expect(onCommand).toHaveBeenLastCalledWith({ op: 'set', control: 'foe.health', targets: ['one'], value: 6 });
    fireEvent.click(screen.getByRole('button', { name: /^Attack: / }));
    fireEvent.click(screen.getByText('Use Slam'));
    const value = { id: 'pack/slam', clip: 'Slam' };
    expect(onCommand).toHaveBeenLastCalledWith({ op: 'set', control: 'foe.attack', targets: ['one'], value });
  });

  it('is copied and deleted', () => {
    const { shell } = open(['translate']);
    fireEvent.click(screen.getByRole('button', { name: 'Copy' }));
    expect(shell.onDuplicate).toHaveBeenCalledWith('one');
    act(() => screen.getByRole('button', { name: 'Delete' }).click());
    expect(shell.onDelete).toHaveBeenCalledWith('one');
    closed();
  });
});
