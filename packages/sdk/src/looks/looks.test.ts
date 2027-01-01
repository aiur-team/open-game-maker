import type { ControlDecl, Envelope } from '@ogm/contracts';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { boot } from '../core/boot.js';
import { createCounterGame } from '../test/fixtures/counter-game.js';
import { takeLooks } from './design.js';
import { createLooks } from './index.js';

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

const BLUE = { tint: '#2f6bff' };
const RED = { tint: '#d03030' };
const control: ControlDecl = {
  id: 'look.things',
  label: 'Colours',
  scope: 'global',
  path: '/globals/look.things',
  default: {},
  widget: {
    kind: 'looks',
    kinds: [
      { id: 'scout', label: 'Scout', group: 'enemy', assets: ['t3:game/scout'] },
      { id: 'hero', label: 'Hero', group: 'player' },
    ],
  },
};
const kinds = control.widget.kind === 'looks' ? control.widget.kinds : [];

describe('createLooks', () => {
  it('finds a figure by kind, group or asset, and its own colour wins', () => {
    const looks = createLooks(kinds);
    looks.set({ 'group:enemy': BLUE });
    for (const who of [{ kind: 'scout' }, { group: 'enemy' }, { asset: 't3:game/scout' }] as const)
      expect(looks.of(who)).toEqual(BLUE);
    expect(looks.of({ kind: 'hero' })).toEqual({});
    looks.set({ 'group:enemy': BLUE, 'kind:scout': RED });
    expect(looks.of({ asset: 't3:game/scout' })).toEqual(RED);
    expect(looks.of({ group: 'enemy' })).toEqual(BLUE);
    // One placed thing's own colour wins over its kind's (#4482).
    expect(looks.of({ kind: 'scout', tint: '#00ff00' })).toEqual({ tint: '#00ff00' });
    expect(looks.of({ kind: 'scout', tint: undefined })).toEqual(RED);
  });

  it('tells about changes only', () => {
    const looks = createLooks(kinds);
    const changed = vi.fn();
    looks.onChange(changed);
    looks.set({ 'group:enemy': BLUE });
    looks.set({ 'group:enemy': BLUE });
    expect(changed).toHaveBeenCalledOnce();
  });
});

describe('takeLooks', () => {
  it('leaves nothing of the colours for the game, also when all globals are replaced', () => {
    const value = { 'group:enemy': BLUE };
    const globals = { speed: 2, 'look.things': value };
    const taken = takeLooks([control], {
      doc: { globals, entities: {} },
      patches: [{ op: 'replace', path: ['globals'], value: globals }],
    });
    expect(taken.looks).toEqual(value);
    expect(taken.only).toBe(false);
    expect(JSON.stringify(taken.stored)).not.toContain('look.things');
    expect(taken.stored.patches[0]).toMatchObject({ value: { speed: 2 } });
  });
});

describe('design.apply with colours', () => {
  let rev = 0;
  const apply = (globals: Record<string, unknown>, ...changed: string[]) =>
    bridge.onMessage!({
      v: 1,
      id: `design-${++rev}`,
      t: 'design.apply',
      payload: {
        rev,
        doc: { globals, entities: {} },
        patches: changed.map((id) => ({ op: 'add', path: ['globals', id], value: globals[id] })),
      },
    } as Envelope<string, unknown>);

  beforeEach(() => {
    bridge.onMessage = undefined;
    bridge.send.mockReset();
  });

  async function start(build: 'draft' | 'published' = 'draft') {
    const { module, metrics } = createCounterGame();
    module.controls = [...module.controls, control];
    const pending = boot(module, { hostOrigin: 'https://app.test', headless: true, build });
    await vi.waitFor(() => expect(bridge.onMessage).toBeTypeOf('function'));
    bridge.onMessage!({
      v: 1,
      id: 'hello',
      t: 'hello',
      payload: { protocol: 1, capabilities: [], mode: 'play', build, playerIndex: 0 },
    });
    return { runtime: await pending, metrics };
  }

  it('draws a colour without the game applying a design, which can end a run', async () => {
    const { runtime, metrics } = await start();
    apply({ 'look.things': { 'group:enemy': BLUE } }, 'look.things');
    expect(runtime.looks.of({ kind: 'scout' })).toEqual(BLUE);
    expect(metrics.applyCalls).toBe(0);
    expect(bridge.send).toHaveBeenCalledWith(
      expect.objectContaining({ t: 'design.applied', payload: { rev, result: 'live' } }),
    );
    runtime.dispose();
  });

  it('stays quiet when the editor confirms the saved colour, and hears the next resync', async () => {
    const { runtime, metrics } = await start();
    const colours = { 'look.things': { 'group:enemy': BLUE } };
    apply(colours, 'look.things');
    apply(colours);
    expect(metrics.applyCalls).toBe(0);
    /* The editor also sends an unchanged design to put a dragged thing back. */
    apply(colours);
    expect(metrics.applyCalls).toBe(1);
    runtime.dispose();
  });

  it('applies a setting the game has not seen yet, though only a colour was changed last', async () => {
    const { runtime, metrics } = await start();
    apply({ 'player.speed': 4, 'look.things': { 'group:enemy': BLUE } }, 'look.things');
    expect(metrics.applyCalls).toBe(1);
    expect(runtime.looks.of({ kind: 'scout' })).toEqual(BLUE);
    runtime.dispose();
  });

  it('takes the colour off when Undo removes the value', async () => {
    const { runtime } = await start();
    apply({ 'look.things': { 'group:enemy': BLUE } }, 'look.things');
    apply({});
    expect(runtime.looks.of({ kind: 'scout' })).toEqual({});
    runtime.dispose();
  });

  it('keeps the old colours when the game refuses the design they came with', async () => {
    const { runtime } = await start();
    apply({ 'look.things': { 'group:enemy': BLUE } }, 'look.things');
    apply({ 'player.speed': 99, 'look.things': { 'group:enemy': RED } }, 'player.speed', 'look.things');
    expect(runtime.looks.of({ kind: 'scout' })).toEqual(BLUE);
    runtime.dispose();
  });

  it('shows a saved colour to a player of the published game', async () => {
    const { runtime } = await start('published');
    apply({ 'look.things': { 'group:enemy': BLUE } });
    expect(runtime.looks.of({ kind: 'scout' })).toEqual(BLUE);
    runtime.dispose();
  });
});
