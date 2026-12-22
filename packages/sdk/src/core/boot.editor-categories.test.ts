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
