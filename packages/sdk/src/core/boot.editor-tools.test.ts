import type { Envelope, GameInstance, HostApi, HostToGame, TestValue } from '@ogm/contracts';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { boot, type BootOptions } from './boot.js';
import type { RuntimeImpl } from './runtime.js';
import { createAchievements } from '../achievements.js';
import { createCounterGame, type CounterDesign, type CounterSave } from '../test/fixtures/counter-game.js';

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

type Counter = GameInstance<CounterDesign, CounterSave>;
let id = 0;
const send = <T extends HostToGame['t']>(t: T, payload: Extract<HostToGame, { t: T }>['payload']) => {
  id += 1;
  bridge.onMessage!({ v: 1, id: `host-${id}`, t, payload });
};
const sent = (t: string) =>
  bridge.send.mock.calls.map(([message]) => message as Envelope<string, unknown>).filter((message) => message.t === t);
const answers = (t: string) => sent(t).map(({ payload }) => payload);

const toggle = (name: string): TestValue => {
  return { id: `test.${name}`, label: name, widget: { kind: 'toggle' }, default: false };
};
const join = () =>
  send('net.players', {
    local: 0,
    players: [0, 1].map((playerIndex) => ({ playerIndex, name: `P${playerIndex}`, connected: true })),
  });

/** The counter game in its editor, with an arena, two cheats and one button; every step it counts one. */
async function start(
  hooks: (instance: Counter) => Partial<Counter> = () => ({}),
  options: BootOptions = {},
  editor: unknown = { test: [toggle('safe'), toggle('still')], play: ['run.new'] },
) {
  const { module } = createCounterGame();
  const setTest = vi.fn();
  let host!: HostApi;
  module.manifest = {
    ...module.manifest,
    capabilities: ['live-edit'],
    editorPanels: [
      {
        id: 'arena',
        controls: [],
        arena: { enemies: [{ id: 'slime', label: 'Slime' }] },
        actions: ['run.new', 'run.wipe'].map((action) => ({ id: action, label: action })),
      },
    ],
    editor: editor as never,
  };
  const mount = module.mount;
  module.mount = async (given, ...rest) => {
    host = given;
    const instance = await mount(given, ...rest);
    return Object.assign(instance, { editorArena: vi.fn(), setTest }, hooks(instance));
  };
  const pending = boot(module, { hostOrigin: 'https://app.test', headless: true, build: 'draft', ...options });
  await vi.waitFor(() => expect(bridge.onMessage).toBeTypeOf('function'));
  const capabilities = ['events.achievement', 'multiplayer'];
  send('hello', { protocol: 1, capabilities, mode: 'edit', build: 'draft', playerIndex: 0 });
  const runtime = (await pending) as RuntimeImpl<CounterDesign, CounterSave>;
  runtime.onStep(() => {
    const save = runtime.instance.serialize();
    save.data.counter += runtime.rng.int(1_000);
    runtime.instance.restore(save);
  });
  const saved = () => {
    const before = sent('save.write').length;
    host.events.emit('checkpoint', {});
    send('lifecycle.suspend', {});
    return sent('save.write').length > before;
  };
  return { runtime, setTest, saved, achievements: createAchievements(host, 'published') };
}

beforeEach(() => {
  bridge.onMessage = undefined;
  bridge.send.mockReset();
});

const cheats = (safe: boolean) => ({ 'test.safe': safe, 'test.still': false });
const arena = (phase: 'edit' | 'play' | 'close', test?: Record<string, unknown>) =>
  send('editor.arena', { phase, layout: [], ...(test ? { test } : {}) });

describe('what a build says the editor can do', () => {
  const list = () => (answers('ready')[0] as { editor: string[] }).editor;

  it('names the hooks that are there and nothing else', async () => {
    const { runtime } = await start(() => ({ worldToScreen: () => null, setTest: undefined, editorArena: undefined }));
    expect(list()).toEqual(['track', 'pick', 'time', 'picture']);
    /* Apps from before the list read these. */
    expect(answers('ready')[0]).toMatchObject({ screenTracking: true });
    runtime.dispose();
  });

  it('says time only where something obeys it', async () => {
    const own = { ownLoop: true };
    (await start(undefined, own)).runtime.dispose();
    expect(list()).not.toContain('time');
    bridge.send.mockReset();
    (await start(() => ({ setTime: vi.fn(), rewinds: true }), own)).runtime.dispose();
    expect(list()).toEqual(expect.arrayContaining(['time', 'mark']));
  });
});

/* A cheated run must not become the player's save, and no cheat may follow into the real one. */
describe('test values', () => {
  it('stay in the arena, where nothing is saved', async () => {
    const { runtime, setTest, saved, achievements } = await start();
    expect(saved()).toBe(true);
    arena('play', { 'test.safe': true });
    expect(setTest.mock.calls).toEqual([[cheats(true)]]);
    achievements.award('win');
    achievements.progress('steps', 9);
    runtime.advance(1_000);
    expect(saved()).toBe(false);
    expect(answers('event')).toEqual([]);
    arena('close');
    expect(setTest).toHaveBeenLastCalledWith(cheats(false));
    /* Earned again in the real run, they count. */
    achievements.award('win');
    achievements.progress('steps', 4);
    expect(answers('event')).toHaveLength(2);
    runtime.advance(100);
    expect(saved()).toBe(true);
    const told = bridge.send.mock.calls.filter(([message]) => (message as { t: string }).t !== 'ready');
    expect(JSON.stringify(told)).not.toContain('test.safe');
    runtime.dispose();
  });

  it('keep saves off until a reload when one was on outside the arena', async () => {
    const { runtime, setTest, saved } = await start();
    send('editor.test', { values: { 'test.safe': true, 'test.gone': 1, 'test.still': 'yes' } });
    expect(setTest).toHaveBeenLastCalledWith(cheats(true));
    send('editor.test', { values: {} });
    expect(setTest).toHaveBeenLastCalledWith(cheats(false));
    runtime.advance(100);
    expect(saved()).toBe(false);
    arena('edit');
    arena('close');
    runtime.advance(100);
    expect(saved()).toBe(false);
    runtime.dispose();
  });

  it('and a slow clock end when a room attaches, and none starts in one', async () => {
    const { runtime, setTest } = await start();
    send('editor.test', { values: cheats(true) });
    send('editor.time', { rate: 0.25 });
    join();
    expect(setTest).toHaveBeenLastCalledWith(cheats(false));
    expect(runtime.timeRate).toBe(1);
    send('editor.test', { values: cheats(true) });
    send('editor.time', { rate: 0 });
    expect(setTest).toHaveBeenCalledTimes(2);
    expect(runtime.timeRate).toBe(1);
    expect(answers('error')).toEqual([
      expect.objectContaining({ code: 'unsupported' }),
      expect.objectContaining({ code: 'unsupported' }),
    ]);
    runtime.dispose();
  });
});

/* A game that fails at ending its test must still get its run back and its room, and its cheats must not be saved. */
it('goes on when the game fails to end a test, and saves nothing from then on', async () => {
  const setTest = vi.fn((values: Readonly<Record<string, unknown>>) => {
    if (values['test.safe'] === false) throw new Error('stuck');
  });
  const quiet = vi.spyOn(console, 'error').mockImplementation(() => undefined);
  const { runtime, saved } = await start(() => ({ setTest }));
  const before = runtime.instance.serialize();
  arena('play', cheats(true));
  send('mode.set', { mode: 'play' });
  runtime.advance(500);
  send('editor.test', { values: cheats(false) });
  arena('close');
  expect(runtime.instance.serialize()).toEqual(before);
  runtime.advance(100);
  expect(saved()).toBe(false);
  send('editor.test', { values: cheats(true) });
  send('net.role', { role: 'host' });
  join();
  expect(runtime.instance.serialize().data.players).toEqual([{ playerIndex: 1, playerId: 'p1' }]);
  quiet.mockRestore();
  runtime.dispose();
});

describe('time in a test', () => {
  it('steps while it stands still, and never through a pause of the player', async () => {
    const { runtime } = await start();
    send('editor.time', { rate: 0 });
    expect(runtime.advance(1_000)).toBe(0);
    send('editor.time', { rate: 0, step: 3 });
    expect(runtime.clock.tick).toBe(3);
    send('lifecycle.pause', {});
    send('editor.time', { rate: 0, step: 1 });
    send('editor.time', { rate: 1 });
    expect(runtime.advance(1_000)).toBe(0);
    expect(runtime.clock.tick).toBe(3);
    send('lifecycle.resume', {});
    expect(runtime.advance(100)).toBe(6);
    runtime.dispose();
  });

  it('lets go of what was held when it stopped, as nobody hears it let go', async () => {
    let held = false;
    const { runtime } = await start();
    runtime.host.input.on('go', (value) => (held = value === true));
    const press = (go: boolean) => send('input.frame', { playerIndex: 0, tick: 0, source: 'gamepad', actions: { go } });
    press(true);
    runtime.advance(50);
    expect(held).toBe(true);
    send('editor.time', { rate: 0 });
    press(false);
    send('editor.time', { rate: 0, step: 1 });
    send('editor.time', { rate: 1 });
    runtime.advance(50);
    expect(held).toBe(false);
    runtime.dispose();
  });

  it('is handed to a game with a loop of its own', async () => {
    const setTime = vi.fn();
    const { runtime } = await start(() => ({ setTime }), { ownLoop: true });
    send('editor.time', { rate: 0, step: 2 });
    expect(setTime.mock.calls).toEqual([[0, 2]]);
    expect(runtime.clock.tick).toBe(0);
    runtime.dispose();
  });
});

describe('again', () => {
  const now = (runtime: RuntimeImpl<CounterDesign, CounterSave>) => ({
    tick: runtime.clock.tick,
    rng: runtime.rng.snapshot(),
    state: runtime.instance.serialize(),
  });

  /* "Try that again" must be the same moment, or what is tried differs for another reason. */
  it('goes back to the exact moment, and saves nothing from then on', async () => {
    const { runtime, saved } = await start(() => ({ rewinds: true }));
    runtime.advance(500);
    send('editor.mark', {});
    const marked = now(runtime);
    runtime.advance(2_000);
    expect(now(runtime)).not.toEqual(marked);
    send('editor.start', { at: 'mark' });
    expect(now(runtime)).toEqual(marked);
    expect([answers('editor.marked'), answers('editor.started')]).toEqual([[{ ok: true }], [{ ok: true }]]);
    runtime.advance(100);
    expect(saved()).toBe(false);
    runtime.dispose();
  });

  it('marks each time play starts, and brings the settings changed since', async () => {
    const applied = vi.fn();
    const { runtime } = await start(({ applyDesign }) => ({
      rewinds: true,
      applyDesign: (next, patches) => {
        applied(next);
        return applyDesign(next, patches);
      },
    }));
    send('mode.set', { mode: 'play' });
    const marked = now(runtime);
    runtime.advance(1_000);
    send('design.apply', { rev: 1, doc: { speed: 5 }, patches: [{ op: 'replace', path: ['speed'], value: 5 }] });
    applied.mockClear();
    send('editor.start', { at: 'mark' });
    expect(now(runtime)).toEqual(marked);
    expect(applied).toHaveBeenLastCalledWith(expect.objectContaining({ speed: 5 }));
    runtime.dispose();
  });

  it('forgets the moment of an earlier run, and brings a whole new design', async () => {
    let safe = true;
    const applyDesign = vi.fn(() => 'live' as const);
    const { runtime } = await start(() => ({ rewinds: true, canSaveNow: () => safe, applyDesign }));
    send('mode.set', { mode: 'play' });
    send('design.apply', { rev: 1, doc: { speed: 5 }, patches: [] });
    applyDesign.mockClear();
    send('editor.start', { at: 'mark' });
    expect(applyDesign).toHaveBeenCalledOnce();
    send('mode.set', { mode: 'edit' });
    safe = false;
    send('mode.set', { mode: 'play' });
    send('editor.start', { at: 'mark' });
    expect(answers('editor.started')).toEqual([{ ok: true }, { ok: false, reason: 'No moment is marked' }]);
    runtime.dispose();
  });

  it('is refused with a reason by a game that cannot, in the arena and at a bad moment', async () => {
    const { runtime } = await start();
    send('editor.mark', {});
    send('editor.start', { at: 'mark' });
    runtime.dispose();
    const unsafe = await start(() => ({ rewinds: true, canSaveNow: () => false }));
    send('editor.mark', {});
    unsafe.runtime.dispose();
    const fighting = await start(() => ({ rewinds: true }));
    arena('edit');
    send('editor.mark', {});
    fighting.runtime.dispose();
    const all = [...answers('editor.marked'), ...answers('editor.started')];
    expect(all).toHaveLength(4);
    for (const answer of all) expect(answer).toEqual({ ok: false, reason: expect.stringMatching(/./u) });
  });
});

describe('from here', () => {
  it('puts the player at the spot under a point, only while editing', async () => {
    const playFrom = vi.fn(([x]: readonly number[]) =>
      x === 1 ? { ok: true as const } : { ok: false as const, reason: 'Outside the level' },
    );
    const { runtime, saved } = await start(() => ({
      playFrom,
      screenToWorld: (x) => (x === 0 ? null : [x < 0.5 ? 1 : 2, 0, 0]),
    }));
    for (const x of [0, 0.6]) send('editor.start', { at: { x, y: 0.5 } });
    runtime.advance(100);
    expect(saved()).toBe(true);
    send('editor.start', { at: { x: 0.2, y: 0.5 } });
    send('mode.set', { mode: 'play' });
    send('editor.start', { at: { x: 0.2, y: 0.5 } });
    expect(answers('editor.started')).toEqual([
      { ok: false, reason: 'Nothing to stand on there' },
      { ok: false, reason: 'Outside the level' },
      { ok: true },
      { ok: false, reason: 'Stop the game first' },
    ]);
    runtime.advance(100);
    expect(saved()).toBe(false);
    runtime.dispose();
  });
});

it('runs an action kept in play while playing, and no other', async () => {
  const editorAction = vi.fn();
  const { runtime } = await start(() => ({ editorAction }));
  send('mode.set', { mode: 'play' });
  for (const action of ['run.new', 'run.wipe']) send('editor.action', { id: action });
  expect(editorAction.mock.calls).toEqual([['run.new']]);
  join();
  send('editor.action', { id: 'run.new' });
  expect(editorAction).toHaveBeenCalledOnce();
  runtime.dispose();
});

/* A list over the bridge's limit is dropped whole, and the editor would wait for it. */
it('answers with as many lines as fit in one message', async () => {
  const lines = vi.fn(() => Array.from({ length: 900 }, (_, at) => ({ id: `l${at}`, text: 'x'.repeat(1_000) })));
  const { runtime } = await start(() => ({ lines }));
  send('editor.lines', { ids: ['l0'] });
  expect(lines).toHaveBeenCalledWith(['l0']);
  const [answer] = answers('editor.linesFound') as [{ lines: { id: string }[] }];
  expect(answer.lines[0]!.id).toBe('l0');
  expect(JSON.stringify(answer).length).toBeLessThan(262_144);
  expect(answer.lines.length).toBeGreaterThan(100);
  runtime.dispose();
});

/* In play it would talk over what is really said. */
it('shows a line to the editor alone, and leaves the save as it was', async () => {
  const showLine = vi.fn((id: string) =>
    id === 'l1' ? { ok: true as const } : { ok: false as const, reason: 'Gone' },
  );
  const { runtime } = await start(() => ({ lines: () => [], showLine }));
  expect((answers('ready')[0] as { editor: string[] }).editor).toContain('line.show');
  const before = JSON.stringify(runtime.instance.serialize());
  send('editor.line.show', { id: 'l1' });
  send('editor.line.show', { id: 'l2' });
  expect(JSON.stringify(runtime.instance.serialize())).toBe(before);
  send('mode.set', { mode: 'play' });
  send('editor.line.show', { id: 'l1' });
  expect(answers('editor.line.shown')).toEqual([
    { ok: true },
    { ok: false, reason: 'Gone' },
    { ok: false, reason: 'The game is running' },
  ]);
  expect(showLine).toHaveBeenCalledTimes(2);
  runtime.dispose();
});

it('plays a build whose editor block is wrong', async () => {
  const { runtime, saved } = await start(undefined, {}, { test: 7, play: 7 });
  expect(runtime.advance(100)).toBe(6);
  expect(saved()).toBe(true);
  expect(answers('error')).toEqual([]);
  runtime.dispose();
});
