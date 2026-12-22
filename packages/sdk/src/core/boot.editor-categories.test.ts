import type { EditorCategory, Envelope, HostToGame } from '@ogm/contracts';
import { expect, it, vi } from 'vitest';
import { boot } from './boot.js';
import { createCounterGame } from '../test/fixtures/counter-game.js';

const bridge = vi.hoisted(() => ({
  onMessage: undefined as ((message: Envelope<string, unknown>) => void) | undefined,
  send: vi.fn(),
}));
vi.mock('@ogm/iframe-bridge', () => ({
  openGameBridge: vi.fn((options: { onMessage: (message: Envelope<string, unknown>) => void }) => {
    bridge.onMessage = options.onMessage;
    return { ready: Promise.resolve(), send: bridge.send, close: vi.fn(), request: vi.fn() };
  }),
}));
let id = 0;
const send = <T extends HostToGame['t']>(t: T, payload: Extract<HostToGame, { t: T }>['payload']) =>
  bridge.onMessage!({ v: 1, id: `host-${++id}`, t, payload });
const errors = () => bridge.send.mock.calls.filter(([envelope]) => envelope.t === 'error').length;

const rocks = { id: 'rocks', label: 'Rocks', kind: 'assets' as const };
const arena: EditorCategory = {
  id: 'arena',
  label: 'Arena',
  icon: 'swords-crossed',
  canvas: 'arena',
  subcategories: [
    { id: 'monsters', label: 'Monsters', kind: 'assets', items: [{ id: 'slime', label: 'Slime' }] },
    { id: 'set', label: 'Set', kind: 'group', subcategories: [{ ...rocks, items: [{ id: 'rock', label: 'Rock' }] }] },
    { id: 'run', label: 'Run', kind: 'controls', controls: [], actions: [{ id: 'run.new', label: 'New run' }] },
  ],
  settings: { controls: [], actions: [{ id: 'enemy.clear', label: 'Clear' }] },
};
const map: EditorCategory = {
  ...arena,
  id: 'map',
  canvas: 'scene',
  subcategories: [{ ...rocks, items: [{ id: 'tree', label: 'Tree' }] }],
  settings: undefined,
};

/* No canvas: nothing is placed, one card is picked and tested. */
const duels: EditorCategory = {
  id: 'duels',
  label: 'Arena',
  icon: 'swords-crossed',
  subcategories: [{ id: 'enemies', label: 'Enemies', kind: 'test', items: [{ id: 'goblin', label: 'Goblin' }] }],
};

async function start(editorCategories: EditorCategory[]) {
  bridge.send.mockReset();
  const { module } = createCounterGame();
  const { mount } = module;
  const editorAction = vi.fn();
  const editorArena = vi.fn();
  module.manifest.editorCategories = editorCategories;
  module.mount = async (...args) => ({ ...(await mount(...args)), editorAction, editorArena });
  const pending = boot(module, { hostOrigin: 'https://app.test', headless: true });
  await vi.waitFor(() => expect(bridge.onMessage).toBeTypeOf('function'));
  send('hello', { protocol: 1, capabilities: [], mode: 'edit', build: 'draft', playerIndex: 0 });
  return { runtime: await pending, editorAction, editorArena };
}
const place = (...enemies: string[]) =>
  send('editor.arena', { phase: 'edit', layout: enemies.map((enemy) => ({ id: enemy, enemy, position: [0, 0, 0] })) });

it('runs the actions a category declares and refuses any other', async () => {
  const { runtime, editorAction } = await start([arena]);
  send('editor.action', { id: 'run.new' });
  send('editor.action', { id: 'enemy.clear' });
  expect(errors()).toBe(0);
  send('editor.action', { id: 'enemy.spawn' });
  expect(editorAction.mock.calls).toEqual([['run.new'], ['enemy.clear']]);
  expect(errors()).toBe(1);
  runtime.dispose();
});

it('places the items of an arena category and refuses any other', async () => {
  const { runtime, editorArena } = await start([arena, map]);
  place('slime', 'rock');
  expect(editorArena).toHaveBeenCalledOnce();
  expect(errors()).toBe(0);
  place('tree');
  place('unknown');
  expect(editorArena).toHaveBeenCalledOnce();
  expect(errors()).toBe(2);
  runtime.dispose();
});

it('places a catalogue asset only from a subcategory that has a catalogue', async () => {
  const asset = 't1:kenney-graveyard-kit/models/coffin.glb@1.0';
  const crypt = { ...rocks, id: 'crypt', label: 'Crypt', catalogue: { path: ['environment'] } };
  const { runtime, editorArena } = await start([
    {
      ...arena,
      subcategories: [
        ...arena.subcategories,
        { id: 'dressing', label: 'Dressing', kind: 'group', subcategories: [crypt] },
      ],
    },
    { ...map, subcategories: [{ ...crypt, id: 'trees' }] },
  ]);
  const placeAsset = (enemy: string) => {
    const placement = { id: `${enemy}-1`, enemy, asset, position: [1, 0, 2] as [number, number, number] };
    send('editor.arena', { phase: 'edit', layout: [placement] });
    return placement;
  };
  const placed = placeAsset('crypt');
  expect(editorArena).toHaveBeenLastCalledWith({ phase: 'edit', layout: [placed] });
  expect(errors()).toBe(0);

  /* No catalogue; an item rather than a subcategory; another canvas; not declared; and the subcategory alone. */
  for (const enemy of ['monsters', 'slime', 'trees', 'unknown']) placeAsset(enemy);
  place('crypt');
  expect(editorArena).toHaveBeenCalledOnce();
  expect(errors()).toBe(5);
  runtime.dispose();
});

it('has no arena without an arena category', async () => {
  const { runtime, editorArena } = await start([map]);
  place();
  expect(editorArena).not.toHaveBeenCalled();
  expect(errors()).toBe(1);
  runtime.dispose();
});

it('tests a picked card with its values, nothing placed, and gives the game back on close', async () => {
  const { runtime, editorArena } = await start([map, duels]);
  const position: [number, number, number] = [0, 0, 0];
  const layout = [{ id: 'goblin', enemy: 'goblin', position, data: { health: 40, count: 2 } }];
  send('editor.arena', { phase: 'play', layout });
  send('mode.set', { mode: 'play' });
  expect(editorArena).toHaveBeenLastCalledWith({ phase: 'play', layout });
  send('input.frame', { playerIndex: 0, tick: 0, source: 'touch', actions: { go: true } });
  runtime.hooks.advanceTime(17);
  expect(runtime.hooks.probes()).toMatchObject({ counter: 1 });

  send('mode.set', { mode: 'edit' });
  send('editor.arena', { phase: 'close', layout: [], operationId: 'edit' });
  expect(editorArena).toHaveBeenLastCalledWith({ phase: 'close', layout });
  expect(runtime.hooks.probes()).toMatchObject({ counter: 0 });
  expect(errors()).toBe(0);

  place('tree');
  expect(editorArena).toHaveBeenCalledTimes(2);
  expect(errors()).toBe(1);
  runtime.dispose();
});
