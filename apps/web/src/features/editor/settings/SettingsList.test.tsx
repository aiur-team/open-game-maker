import { act, fireEvent, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { ControlDecl, EditorCategory, EditorCommand, Patch } from '@ogm/contracts/browser';

import type { ArenaControls } from '../arena';
import type { GameFrameController } from '../frame';
import { renderEditor } from '../shell/shell.testing';
import Controls from '../slots/controls';
import Settings from '../slots/settings';
import { createIntent } from '../transactions';

const declare = (id: string, label: string, widget: unknown, value: unknown, extra = {}) =>
  ({ id, label, scope: 'global', path: `/globals/${id}`, widget, default: value, ...extra }) as unknown as ControlDecl;
const speed = declare('game.speed', 'Speed', { kind: 'slider', min: 0, max: 10, unit: 'x' }, 1);
const floors = declare('game.floors', 'Floors', { kind: 'count', min: 1, max: 9, semantics: 'param' }, 5);
const ai = declare('game.ai', 'Enemy AI', { kind: 'toggle' }, true);
const goblins = declare(
  'game.goblins',
  'Goblins',
  { kind: 'count', min: 0, max: 6, semantics: 'instances', prefab: 'goblin' },
  0,
  {
    scope: 'prefab',
    prefab: 'goblin',
  },
);
const spawn = declare('game.spawn', 'Spawn point', { kind: 'place' }, null);

const gear = (controls: string[], extra: Partial<EditorCategory> = {}): EditorCategory => ({
  id: 'tuning',
  label: 'Tuning',
  icon: 'sliders',
  subcategories: [{ id: 'run', label: 'Run', kind: 'controls', controls: [] }],
  settings: { controls },
  ...extra,
});

/** The settings panel open, over a session that takes each change at once and a game that is sent the design. */
function openSettings({
  declared = [speed, floors, ai],
  category = gear(declared.map(({ id }) => id)),
  globals = {},
  entities = {},
  session = {},
  errorCode,
  ...props
}: Omit<NonNullable<Parameters<typeof renderEditor>[0]>, 'categories' | 'manifest'> & {
  declared?: ControlDecl[];
  category?: EditorCategory;
  globals?: Record<string, unknown>;
  entities?: Record<string, unknown>;
  errorCode?: string;
} = {}) {
  const applyDesign = vi.fn();
  const frame = { applyDesign, state: () => ({ errorCode }) } as unknown as GameFrameController;
  const doc = { schemaVersion: 1, globals, entities } as never;
  const onCommand = vi.fn((command: EditorCommand) => {
    const now = editor.sessionStore.getState();
    act(() =>
      editor.sessionStore.setState({ doc: createIntent(now.doc, [command], 'Changed').doc, headRev: now.headRev + 1 }),
    );
    editor.update();
  });
  const editor = renderEditor({
    categories: [category],
    manifest: { controls: declared } as never,
    slots: { settings: Settings, controls: Controls },
    session: { doc, ...session },
    defaults: { schemaVersion: 1, globals: {}, entities } as never,
    frame,
    onCommand,
    onPanelSave: vi.fn(),
    ...props,
  });
  if (category.settings) fireEvent.click(screen.getByRole('button', { name: 'Settings' }));
  return { ...editor, applyDesign, onCommand };
}
const slider = (name: string) => screen.getByRole<HTMLInputElement>('slider', { name });
const move = (name: string, value: number) => fireEvent.change(slider(name), { target: { value: String(value) } });
const wait = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));

beforeEach(() => void vi.useFakeTimers());
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('the settings of a category', () => {
  it('draws numbers and counts as sliders, and leaves out what is placed on the canvas', () => {
    openSettings({ declared: [speed, floors, ai, spawn] });
    expect(slider('Speed').value).toBe('1');
    expect(slider('Floors')).toMatchObject({ value: '5', min: '1', max: '9' });
    expect(screen.getByRole('switch', { name: 'Enemy AI' })).toBeChecked();
    expect(screen.queryByText('Spawn point')).toBeNull();
    expect(screen.queryByText('Placement')).toBeNull();
    expect(screen.queryByRole('button', { name: /increase|decrease|more|fewer/iu })).toBeNull();
  });

  it('shows the running game every step of a drag, and saves the last one once', async () => {
    const { applyDesign, onCommand } = openSettings();
    fireEvent.pointerDown(slider('Speed'));
    for (const value of [2, 3, 4]) move('Speed', value);
    await wait(5_000);
    expect(applyDesign.mock.calls.map(([, doc]) => doc.globals['game.speed'])).toEqual([2, 3, 4]);
    expect(applyDesign.mock.lastCall?.[2]).toEqual([{ op: 'add', path: ['globals', 'game.speed'], value: 4 }]);
    expect(onCommand).not.toHaveBeenCalled();
    fireEvent.pointerUp(slider('Speed'));
    expect(onCommand.mock.calls).toEqual([[{ op: 'set', control: 'game.speed', targets: 'global', value: 4 }]]);
    await wait(5_000);
    expect(slider('Speed').value).toBe('4');
    expect(onCommand).toHaveBeenCalledTimes(1);
  });

  it('sends nothing for a drag that ends where it began, and puts the game back', () => {
    const { applyDesign, onCommand } = openSettings({ globals: { 'game.speed': 1 } });
    fireEvent.pointerDown(slider('Speed'));
    move('Speed', 6);
    move('Speed', 1);
    fireEvent.pointerUp(slider('Speed'));
    expect(onCommand).not.toHaveBeenCalled();
    expect(applyDesign.mock.lastCall?.[1].globals['game.speed']).toBe(1);
    expect(applyDesign.mock.lastCall?.[2]).toEqual([{ op: 'replace', path: ['globals', 'game.speed'], value: 1 }]);
  });

  it.each([
    ['nothing has moved for a while', () => wait(600)],
    ['the slider loses focus', async () => void fireEvent.blur(slider('Speed'))],
    ['Enter is pressed', async () => void fireEvent.keyDown(slider('Speed'), { key: 'Enter' })],
    ['the panel closes', async () => void fireEvent.click(screen.getByRole('button', { name: 'Run' }))],
  ])('saves keyboard and controller steps once %s', async (_, stop) => {
    const { onCommand } = openSettings();
    for (const value of [2, 3]) {
      move('Speed', value);
      await wait(400);
    }
    expect(onCommand).not.toHaveBeenCalled();
    await stop();
    expect(onCommand.mock.calls).toEqual([[{ op: 'set', control: 'game.speed', targets: 'global', value: 3 }]]);
  });

  it('saves a switch at once', () => {
    const { onCommand } = openSettings();
    fireEvent.click(screen.getByRole('switch', { name: 'Enemy AI' }));
    expect(onCommand.mock.calls).toEqual([[{ op: 'set', control: 'game.ai', targets: 'global', value: false }]]);
  });

  it('goes back to the design when a change could not be saved', async () => {
    const { sessionStore, update } = openSettings({ onCommand: vi.fn() });
    move('Speed', 3);
    fireEvent.blur(slider('Speed'));
    act(() => sessionStore.setState({ saved: 'saving' }));
    update();
    await wait(100);
    expect(slider('Speed').value).toBe('3');
    act(() => sessionStore.setState({ saved: 'saved' }));
    update();
    await wait(100);
    expect(slider('Speed').value).toBe('1');
  });

  it('follows an Undo while the change waits for the server', async () => {
    const { sessionStore, update, onCommand } = openSettings();
    move('Speed', 3);
    fireEvent.blur(slider('Speed'));
    expect(onCommand).toHaveBeenCalledOnce();
    act(() => sessionStore.setState({ saved: 'retrying' }));
    update();
    await wait(100);
    expect(slider('Speed').value).toBe('3');
    act(() => sessionStore.setState({ doc: { ...sessionStore.getState().doc, globals: {} } }));
    update();
    expect(slider('Speed').value).toBe('1');
  });

  it('goes back when the change is refused while others wait for the server', async () => {
    const { sessionStore, update } = openSettings({ onCommand: vi.fn(), session: { saved: 'retrying' } });
    move('Speed', 3);
    fireEvent.blur(slider('Speed'));
    await wait(100);
    expect(slider('Speed').value).toBe('3');
    act(() => sessionStore.setState({ error: 'Could not apply this change. Please try again.' }));
    update();
    await wait(100);
    expect(slider('Speed').value).toBe('1');
  });
});

describe('a setting the running game has another value for than the design', () => {
  const options = ['Easy', 'Hard'].map((label) => ({ value: label.toLowerCase(), label }));
  const mode = declare('game.mode', 'Mode', { kind: 'choice', options }, 'easy');
  const inDesign: Record<string, unknown> = { 'game.speed': 4, 'game.ai': true, 'game.mode': 'hard' };
  const inGame = { 'game.speed': 1, 'game.ai': false, 'game.mode': 'easy' };
  const tapSwitch = () => fireEvent.click(screen.getByRole('switch', { name: 'Enemy AI' }));
  const tap = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
  const isOn = (role: string, name: string, state: string) =>
    screen.getByRole(role, { name }).getAttribute(state) === 'true';
  const shown = () => ({
    'game.speed': Number(slider('Speed').value),
    'game.ai': isOn('switch', 'Enemy AI', 'aria-checked'),
    'game.mode': options.find(({ label }) => isOn('button', label, 'aria-pressed'))?.value,
  });

  /** A game with settings in its own save: it takes what a change names, and reports what it has. */
  function openBeside(values: Record<string, unknown>) {
    const editor = openSettings({
      declared: [speed, ai, mode],
      globals: inDesign,
      panelState: { tuning: { visible: true, values } },
    });
    editor.applyDesign.mockImplementation((_rev: number, _doc: unknown, patches: Patch[]) => {
      for (const { path, value } of patches) values[String(path[1])] = value;
    });
    return { ...editor, report: () => editor.update() };
  }

  it.each([
    ['number', 'game.speed', () => void move('Speed', 4)],
    ['switch', 'game.ai', tapSwitch],
    ['choice', 'game.mode', () => tap('Hard')],
  ])('brings the game to the %s in the design, with nothing to save', async (_, id, choose) => {
    const { applyDesign, onCommand, report } = openBeside({ ...inGame });
    expect(shown()).toEqual(inGame);
    choose();
    report();
    await wait(5_000);
    const change = { op: 'replace', path: ['globals', id], value: inDesign[id] };
    expect(applyDesign.mock.calls.map(([, doc, patches]) => [doc.globals, patches])).toEqual([[inDesign, [change]]]);
    expect(shown()).toEqual({ ...inGame, [id]: inDesign[id] });
    expect(onCommand).not.toHaveBeenCalled();
  });

  it.each<[string, keyof typeof inGame, (report: () => void) => unknown]>([
    ['number', 'game.speed', () => [2, 1].map((value) => move('Speed', value))],
    /* A tap turns a switch over, so what the game has is two taps away. */
    ['switch', 'game.ai', (report) => [tapSwitch(), report(), tapSwitch()]],
    ['choice', 'game.mode', () => tap('Easy')],
  ])('saves the %s of the game once that is chosen', async (_, id, choose) => {
    const { onCommand, report } = openBeside({ ...inGame });
    choose(report);
    await wait(5_000);
    expect(onCommand.mock.calls).toEqual([[{ op: 'set', control: id, targets: 'global', value: inGame[id] }]]);
  });

  it('neither saves nor sends a value that both have', async () => {
    const { applyDesign, onCommand } = openBeside({ ...inDesign });
    tap('Hard');
    await wait(5_000);
    expect(applyDesign).not.toHaveBeenCalled();
    expect(onCommand).not.toHaveBeenCalled();
  });

  it('tells it about everything the setting belongs to, also where the design has the value', () => {
    const own = { scope: 'prefab', prefab: 'goblin' };
    const health = declare('unit.health', 'Health', { kind: 'slider', min: 0, max: 9 }, 1, own);
    const goblin = (id: string, props: object) => ({ id, prefab: 'goblin', props });
    const entities = { a: goblin('a', { 'unit.health': 4 }), b: goblin('b', {}) };
    const { applyDesign, onCommand } = openSettings({
      declared: [health],
      entities,
      session: { selection: ['a'] },
    });
    for (const value of [6, 4]) move('Health', value);
    expect(applyDesign.mock.lastCall?.[2]).toEqual([
      { op: 'replace', path: ['entities', 'a', 'props', 'unit.health'], value: 4 },
      { op: 'add', path: ['entities', 'b', 'props', 'unit.health'], value: 4 },
    ]);
    fireEvent.blur(slider('Health'));
    expect(onCommand.mock.calls).toEqual([[{ op: 'set', control: 'unit.health', targets: ['a', 'b'], value: 4 }]]);
  });
});

describe('the buttons under the settings', () => {
  it('reverts, resets one setting and saves as default', () => {
    const onPanelRevert = vi.fn();
    const onPanelSave = vi.fn();
    openSettings({ globals: { 'game.speed': 3, 'game.floors': 2 }, onPanelRevert, onPanelSave });
    const ids = (mock: typeof onPanelRevert) =>
      mock.mock.lastCall?.[0].map((change: { context: { control: ControlDecl } }) => change.context.control.id);
    fireEvent.click(screen.getByRole('button', { name: 'Reset Speed' }));
    expect(ids(onPanelRevert)).toEqual(['game.speed']);
    expect(slider('Speed')).toHaveFocus();
    fireEvent.click(screen.getByRole('button', { name: 'Revert' }));
    expect(ids(onPanelRevert)).toEqual(['game.speed', 'game.floors']);
    fireEvent.click(screen.getByRole('button', { name: 'Save as default' }));
    expect(onPanelSave).toHaveBeenCalledOnce();
  });

  it('has no Save as default where players have no version to replace', () => {
    openSettings({ globals: { 'game.speed': 3 }, onPanelSave: undefined });
    expect(screen.getByRole('button', { name: 'Revert' })).toBeEnabled();
    expect(screen.queryByRole('button', { name: 'Save as default' })).toBeNull();
  });

  it('has nothing to revert or save while nothing is changed', () => {
    openSettings();
    expect(screen.getByRole('button', { name: 'Revert' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Save as default' })).toBeDisabled();
    expect(screen.queryByRole('button', { name: 'Reset Speed' })).toBeNull();
  });

  it('says so when the game refused a change', () => {
    openSettings({ errorCode: 'apply_failed' });
    expect(screen.getByRole('alert')).toHaveTextContent('The game refused this change. Revert it, then try again.');
  });

  it('locks a design that cannot be edited or was not saved', () => {
    openSettings({ session: { readOnly: true } });
    expect(slider('Speed')).toBeDisabled();
    expect(screen.getByRole('switch', { name: 'Enemy AI' })).toBeDisabled();
  });

  it('puts the arena layout back', () => {
    const arena = { active: true, pending: 0, layout: [], reset: vi.fn(), close: vi.fn() } as unknown as ArenaControls;
    openSettings({ category: gear(['game.speed'], { canvas: 'arena' }), arena });
    fireEvent.click(screen.getByRole('button', { name: 'Reset layout' }));
    expect(arena.reset).toHaveBeenCalled();
  });

  it('has the board’s buttons first, then what the board does not draw', () => {
    const arena = { active: true, pending: 0, layout: [], close: vi.fn() } as unknown as ArenaControls;
    openSettings({ category: gear(['game.speed', 'game.floors'], { canvas: 'arena' }), arena });
    const names = () =>
      [...document.querySelectorAll('.set :is(button, input)')].map(
        (item) => item.getAttribute('aria-label') ?? item.textContent,
      );
    expect(names()).toEqual([
      ...['Speed', 'Floors', 'Reset layout', 'Load layout', 'Revert', 'Save layout'],
      ...['Snap', 'Grid size', 'Clear all', 'Compare', 'Save as default', 'Keep these values as a preset'],
    ]);
    expect(screen.getByRole('button', { name: 'Save layout' })).toHaveClass('ogm-tone-go');
  });

  it('takes a slider back on its yellow value, with nothing beside the track', () => {
    openSettings({ globals: { 'game.speed': 3, 'game.ai': false }, onPanelRevert: vi.fn() });
    const reset = screen.getByRole('button', { name: 'Reset Speed' });
    expect(reset).toHaveTextContent('3x');
    expect(reset.parentElement?.tagName).toBe('OUTPUT');
    expect(reset.closest('.ogm-dev-control')!.querySelector('svg')).toBeNull();
    /* A switch has no value to press. */
    expect(screen.getByRole('button', { name: 'Reset Enemy AI' })).toHaveClass('ogm-glass-reset');
  });

  it('moves between Revert and Save as default with Left and Right, and has Compare under them', () => {
    openSettings({ globals: { 'game.speed': 3 } });
    const revert = screen.getByRole('button', { name: 'Revert' });
    const save = screen.getByRole('button', { name: 'Save as default' });
    act(() => save.focus());
    fireEvent.keyDown(save, { key: 'ArrowLeft' });
    expect(revert).toHaveFocus();
    fireEvent.keyDown(revert, { key: 'ArrowRight' });
    expect(save).toHaveFocus();
    const compare = screen.getByRole('button', { name: 'Compare' });
    expect(save.compareDocumentPosition(compare) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });
});

describe('a count of things in the design', () => {
  const goblin = (id: string) => ({ id, prefab: 'goblin', props: {} });
  const two = { a: goblin('a'), b: goblin('b') };

  it('adds them one by one until there are as many as the slider says', async () => {
    const onInstanceCount = vi.fn(async ({ targetIds }: { targetIds: readonly string[] }) => {
      const { doc } = editor.sessionStore.getState();
      const id = `new${targetIds.length}`;
      act(() =>
        editor.sessionStore.setState({ doc: { ...doc, entities: { ...doc.entities, [id]: goblin(id) } } as never }),
      );
      editor.update();
      return { ok: true as const };
    });
    const editor = openSettings({ declared: [goblins], entities: two, onInstanceCount });
    expect(slider('Goblins').value).toBe('2');
    move('Goblins', 4);
    fireEvent.blur(slider('Goblins'));
    await wait(100);
    expect(onInstanceCount.mock.calls.map(([call]) => call)).toEqual([
      { direction: 1, prefab: 'goblin', targetIds: ['a', 'b'] },
      { direction: 1, prefab: 'goblin', targetIds: ['a', 'b', 'new2'] },
    ]);
    expect(slider('Goblins').value).toBe('4');
  });

  it('stops where the game has no room, and says why', async () => {
    const onInstanceCount = vi.fn(async () => ({ ok: false as const, reason: 'No room left.' }));
    openSettings({ declared: [goblins], entities: two, onInstanceCount });
    move('Goblins', 5);
    fireEvent.blur(slider('Goblins'));
    await wait(100);
    expect(onInstanceCount).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('alert')).toHaveTextContent('No room left.');
    expect(slider('Goblins').value).toBe('2');
  });
});

it('draws the same list for a chip, with the actions of the game', () => {
  const onPanelAction = vi.fn();
  const actions = [
    { id: 'run.clear', label: 'Clear save' },
    { id: 'run.new', label: 'New run' },
  ];
  const chip = { id: 'run', label: 'Run', kind: 'controls' as const, controls: ['game.speed'], actions };
  const category = gear([], { settings: undefined, subcategories: [chip] });
  const { unmount } = openSettings({ category, onPanelAction });
  expect(slider('Speed')).toBeEnabled();
  fireEvent.click(screen.getByRole('button', { name: 'New run' }));
  fireEvent.click(screen.getByRole('button', { name: 'Clear save' }));
  expect(onPanelAction.mock.calls).toEqual([['run.new'], ['run.clear']]);
  /* The list ends with the game's own buttons until Revert has something to do (V2LokiTuning). */
  const tucked = () => screen.getByRole('button', { name: 'Revert' }).closest('.set')!.matches('[data-tucked]');
  expect(tucked()).toBe(true);
  unmount();
  openSettings({ category, globals: { 'game.speed': 3 } });
  expect(tucked()).toBe(false);
});
