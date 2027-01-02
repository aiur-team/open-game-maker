import { POINTER_CONTROLS_CAPABILITY, TOUCH_CONTROLS_CAPABILITY, type ActionFrame } from '@ogm/contracts/input';
import { expect, it, vi } from 'vitest';

import { launch, manifest, message } from '../external/boot-test-fixture.js';
import { createExternalShim, type ExternalShimOptions } from './external.js';

const touchHost = ['host.pause', 'host.menuResume', POINTER_CONTROLS_CAPABILITY, TOUCH_CONTROLS_CAPABILITY];

async function start(options: Partial<ExternalShimOptions>, capabilities?: string[], loaded?: Promise<void>) {
  const frames: ActionFrame[] = [];
  const adapter = createExternalShim({
    actions: ['go', 'start'],
    start(_context, host) {
      host.onInput((frame) => frames.push(frame));
      return { runtime: { setPaused() {}, dispose() {} }, ...(loaded ? { loaded } : {}) };
    },
    ...options,
  });
  const runtime = await launch(adapter, false, manifest(), undefined, capabilities);
  let tick = 0;
  const send = (source: ActionFrame['source'], actions: ActionFrame['actions'], extra: Partial<ActionFrame> = {}) => {
    message('input.frame', { playerIndex: 0, tick: ++tick, source, actions, ...extra });
    runtime.clock.advance(20);
  };
  const seen = () => frames.map(({ source, actions }) => [source, actions]);
  return { adapter, runtime, send, seen };
}

const finger = (kind: 'start' | 'move' | 'end', x: number) => ({
  touches: [{ kind, id: 3, position: { x, y: 0.5 } }],
});

it('names the device of a press, and the same one on its release', async () => {
  const { runtime, adapter, send, seen } = await start({ passSource: true });
  try {
    send('touch', { go: true });
    send('touch', { go: false });
    adapter.input.bindings.go!(true, 0, 'pointer');
    adapter.input.bindings.go!(false, 0, 'gamepad');
    send('keyboard', { go: true });
    adapter.input.release();
    expect(seen()).toEqual([
      ['touch', { go: true }],
      ['touch', { go: false }],
      ['pointer', { go: true }],
      ['pointer', { go: false }],
      ['keyboard', { go: true }],
      ['keyboard', {}],
    ]);
  } finally {
    runtime.dispose();
  }
});

it('says gamepad for every device without the option, and calls bindings as before', async () => {
  const { runtime, adapter, send, seen } = await start({});
  const binding = vi.spyOn(adapter.input.bindings, 'go');
  try {
    send('touch', { go: true });
    expect(seen()).toEqual([['gamepad', { go: true }]]);
    expect(binding.mock.calls).toEqual([[true, 0]]);
  } finally {
    runtime.dispose();
  }
});

it('hands over each finger once the engine runs, and lifts it on a pause', async () => {
  let finish!: () => void;
  const loaded = new Promise<void>((resolve) => (finish = resolve));
  const receiveTouch = vi.fn();
  const { runtime, send } = await start({ receiveTouch }, touchHost, loaded);
  send('touch', {}, finger('start', 0.1));
  expect(receiveTouch).not.toHaveBeenCalled();
  finish();
  await new Promise((resolve) => setTimeout(resolve));
  send('touch', {}, finger('start', 0.2));
  send('touch', {}, finger('move', 0.4));
  message('lifecycle.pause', {});
  runtime.dispose();
  expect(receiveTouch.mock.calls.map(([contact]) => [contact.kind, contact.position.x])).toEqual([
    ['start', 0.2],
    ['move', 0.4],
    ['cancel', 0.4],
  ]);
});

it('starts without fingers on a host that does not send them', async () => {
  const receiveTouch = vi.fn();
  const { runtime, send, seen } = await start({ receiveTouch });
  try {
    send('touch', { go: true }, finger('start', 0.1));
    expect(receiveTouch).not.toHaveBeenCalled();
    expect(seen()).toEqual([['gamepad', { go: true }]]);
  } finally {
    runtime.dispose();
  }
});

it('passes on the state for tests and the check for typed text', async () => {
  const types = vi.fn(() => false);
  const { runtime, adapter } = await start({ types, state: () => ({ tick: 4 }) });
  try {
    expect(adapter.input.types).toBe(types);
    expect(runtime.hooks.renderGameToText()).toMatchObject({ state: { tick: 4 } });
  } finally {
    runtime.dispose();
  }
  const plain = createExternalShim({ actions: [], start: () => ({ runtime: { setPaused() {}, dispose() {} } }) });
  expect(Object.keys(plain)).not.toContain('state');
  expect(Object.keys(plain.input).sort()).toEqual(['bindings', 'disableNativeReaders', 'release']);
});
