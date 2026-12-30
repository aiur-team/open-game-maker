import type { Envelope, HostToGame } from '@ogm/contracts';
import type { EditorRing, GameInstance } from '@ogm/contracts/game';
import { expect, it, vi } from 'vitest';

import { createCounterGame } from '../test/fixtures/counter-game.js';
import { boot } from './boot.js';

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
const send = (message: Pick<HostToGame, 't' | 'payload'>) =>
  bridge.onMessage!({ v: 1, id: `host-${++id}`, ...message } as never);
const show = (...rings: EditorRing[]) => send({ t: 'editor.rings', payload: { rings } });
const answers = (type: string) =>
  bridge.send.mock.calls.filter(([{ t }]) => t === type).map(([{ payload }]) => payload);

const ring: EditorRing = { id: 'brute', state: 'selected', width: 75.6, height: 30.6, line: 3, color: '#4da3ff' };
const worldToScreen = () => ({ x: 0.5, y: 0.5 });

type Hooks = Partial<GameInstance<never, never>>;
async function start(hooks: Hooks, manifest: object = {}) {
  bridge.send.mockReset();
  bridge.onMessage = undefined;
  const { module } = createCounterGame();
  const { mount } = module;
  module.manifest = { ...module.manifest, ...manifest };
  module.mount = async (...args) => ({ ...(await mount(...args)), ...hooks }) as never;
  const pending = boot(module, { hostOrigin: 'https://app.test', headless: true });
  await vi.waitFor(() => expect(bridge.onMessage).toBeTypeOf('function'));
  const payload = { protocol: 1, capabilities: [], mode: 'edit', build: 'draft', playerIndex: 0 };
  bridge.onMessage!({ v: 1, id: 'hello', t: 'hello', payload });
  return pending;
}

it('names the rings only with both hooks they need', async () => {
  const drawRings = () => true;
  for (const [hooks, named] of [
    [{ drawRings, worldToScreen }, true],
    [{ drawRings }, false],
    [{ worldToScreen }, false],
  ] as const) {
    (await start(hooks)).dispose();
    expect((answers('ready') as { editor: string[] }[])[0]!.editor.includes('rings')).toBe(named);
  }
});

it('hands the game each list whole and says that it drew it', async () => {
  const drawRings = vi.fn(() => true);
  const runtime = await start({ drawRings, worldToScreen });
  drawRings.mockClear();
  show(ring, { ...ring, id: 'scout', state: 'locked' });
  show();
  expect(drawRings.mock.calls).toEqual([[[ring, { ...ring, id: 'scout', state: 'locked' }]], [[]]]);
  expect(answers('editor.ringsDrawn')).toEqual([{ drawn: true }, { drawn: true }]);
  runtime.dispose();
});

it('leaves a game that says no, or fails at it, without any', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  for (const fails of [false, true]) {
    const drawRings = vi.fn((rings: readonly EditorRing[]) => {
      if (fails && rings.length) throw new Error('no floor');
      return false;
    });
    const runtime = await start({ drawRings, worldToScreen });
    drawRings.mockClear();
    show(ring);
    expect(answers('editor.ringsDrawn')).toEqual([{ drawn: false }]);
    expect(drawRings).toHaveBeenLastCalledWith([]);
    runtime.dispose();
  }
});

it('takes them away before a run begins, and not for one that is refused', async () => {
  const drawRings = vi.fn(() => true);
  let refuses = true;
  const runtime = await start(
    {
      drawRings,
      worldToScreen,
      editorArena: ({ phase }) => {
        if (phase === 'play' && refuses) throw new Error('no room');
      },
    },
    { editorCategories: [{ id: 'arena', label: 'Arena', icon: 'x', canvas: 'arena', subcategories: [] }] },
  );
  const arena = (phase: 'edit' | 'play') => send({ t: 'editor.arena', payload: { phase, layout: [] } });
  arena('edit');
  show(ring);
  drawRings.mockClear();
  arena('play');
  expect(drawRings).not.toHaveBeenCalled();
  refuses = false;
  arena('play');
  expect(drawRings.mock.calls).toEqual([[[]]]);
  show(ring);
  drawRings.mockClear();
  send({ t: 'mode.set', payload: { mode: 'play' } });
  expect(drawRings.mock.calls).toEqual([[[]]]);
  runtime.dispose();
});
