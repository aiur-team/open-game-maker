import type { ControlDecl, Envelope, Patch } from '@ogm/contracts';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';

import { createCounterGame } from '../test/fixtures/counter-game.js';
import { boot } from './boot.js';
import { designAtControlPaths } from './control-paths.js';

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

const control = (id: string, path: string): ControlDecl => ({
  id,
  label: id,
  scope: 'global',
  path,
  widget: { kind: 'slider', min: 0, max: 100 },
  default: 0,
});

/* Strict, like Blobs VS Blocks: a value left under its control's id is refused. */
const designSchema = z.strictObject({
  globals: z
    .strictObject({
      'player.speed': z.number().default(5),
      tuning: z.strictObject({ startFloor: z.number().default(1), godMode: z.boolean().default(false) }).prefault({}),
      attack: z
        .strictObject({ power: z.array(z.number()).length(4).default([0, 1, 2, 4]), queue: z.number().default(12) })
        .prefault({}),
      'odd/~name': z.number().default(0),
    })
    .prefault({}),
});
const game = {
  designSchema,
  controls: [
    control('player.speed', '/globals/player.speed'),
    control('tuning.startfloor', '/globals/tuning/startFloor'),
    control('attack.power.n2', '/globals/attack/power/2'),
    control('odd.name', '/globals/odd~1~0name'),
  ],
};
const read = (globals: Record<string, unknown>, patches: Patch[] = []) => {
  const next = designAtControlPaths(game, { doc: { globals }, patches });
  return { globals: designSchema.parse(next.doc).globals, patches: next.patches };
};

describe('designAtControlPaths', () => {
  it('puts a stored value where its control says the game reads it', () => {
    expect(read({ 'tuning.startfloor': 4 }).globals.tuning).toEqual({ startFloor: 4, godMode: false });
    expect(read({ 'odd.name': 3 }).globals['odd/~name']).toBe(3);
  });

  it("starts a missing parent from the game's default, so an array and its siblings stay whole", () => {
    expect(read({ 'attack.power.n2': 9 }).globals.attack).toEqual({ power: [0, 1, 9, 4], queue: 12 });
  });

  it('keeps the values the design already holds next to it', () => {
    const tuning = { startFloor: 2, godMode: true };
    expect(read({ tuning, 'tuning.startfloor': 4 }).globals.tuning).toEqual({ startFloor: 4, godMode: true });
  });

  it('names the declared path in the patches, and a removed value is the default again', () => {
    const removed = read({}, [
      { op: 'remove', path: ['globals', 'tuning.startfloor'] },
      { op: 'replace', path: ['globals', 'attack.power.n2'], value: 9 },
      { op: 'replace', path: ['entities', 'tuning.startfloor'], value: 1 },
    ]);
    expect(removed.globals.tuning.startFloor).toBe(1);
    expect(removed.patches).toEqual([
      { op: 'remove', path: ['globals', 'tuning', 'startFloor'] },
      { op: 'replace', path: ['globals', 'attack', 'power', '2'], value: 9 },
      { op: 'replace', path: ['entities', 'tuning.startfloor'], value: 1 },
    ]);
  });

  it('leaves a design alone when every value is already where the game reads it', () => {
    const stored = {
      doc: { globals: { 'player.speed': 7, tuning: { startFloor: 3 } } },
      patches: [{ op: 'replace' as const, path: ['globals', 'player.speed'], value: 7 }],
    };
    const next = designAtControlPaths(game, stored);
    expect(next.doc).toBe(stored.doc);
    expect(next.patches).toEqual(stored.patches);
  });

  it('does not change the stored design', () => {
    const doc = { globals: { 'tuning.startfloor': 4, tuning: { startFloor: 1, godMode: false } } };
    const before = structuredClone(doc);
    designAtControlPaths(game, { doc, patches: [] });
    expect(doc).toEqual(before);
  });

  it("moves both values when one control's path starts at the other's id", () => {
    const controls = [control('fog.depth', '/globals/sky.fog/depth'), control('sky.fog', '/globals/sky/fog')];
    const doc = { globals: { 'fog.depth': 2, 'sky.fog': 1 } };
    const next = designAtControlPaths({ designSchema, controls }, { doc, patches: [] });
    expect(next.doc).toEqual({ globals: { 'sky.fog': { depth: 2 }, sky: { fog: 1 } } });
  });
});

describe('design.apply', () => {
  let nextId = 0;
  const send = (t: string, payload: unknown) =>
    bridge.onMessage!({ v: 1, id: `host-${++nextId}`, t, payload } as Envelope<string, unknown>);

  beforeEach(() => {
    bridge.onMessage = undefined;
    bridge.send.mockReset();
  });

  /* The counter game reads `player.speed` at `/speed`. */
  async function start() {
    const { module } = createCounterGame();
    const mount = module.mount;
    const edits = vi.fn();
    module.manifest = {
      ...module.manifest,
      editorPanels: [{ id: 'arena', controls: [], arena: { enemies: [{ id: 'slime', label: 'Slime' }] } }],
    };
    module.mount = async (...args) => {
      const instance = await mount(...args);
      const applyDesign = instance.applyDesign.bind(instance);
      return {
        ...instance,
        editorArena: vi.fn(),
        applyDesign: (design, patches) => {
          edits(design.speed, structuredClone(patches));
          return applyDesign(design, patches);
        },
      };
    };
    const pending = boot(module, { hostOrigin: 'https://app.test', headless: true });
    await vi.waitFor(() => expect(bridge.onMessage).toBeTypeOf('function'));
    send('hello', { protocol: 1, capabilities: [], mode: 'edit', build: 'draft', playerIndex: 0 });
    return { runtime: await pending, edits };
  }
  const stored = {
    rev: 1,
    doc: { globals: { 'player.speed': 4 }, entities: {} },
    patches: [{ op: 'add', path: ['globals', 'player.speed'], value: 4 }],
  };
  const atPath = [{ op: 'add', path: ['speed'], value: 4 }];

  it('gives the running game an edit that is stored under its control id', async () => {
    const { runtime, edits } = await start();
    send('design.apply', stored);
    expect(edits).toHaveBeenCalledExactlyOnceWith(4, atPath);
    expect(bridge.send).toHaveBeenCalledWith(
      expect.objectContaining({ t: 'design.applied', payload: { rev: 1, result: 'live' } }),
    );
    runtime.dispose();
  });

  it('gives the game the same edit again when an arena closes', async () => {
    const { runtime, edits } = await start();
    send('editor.arena', { phase: 'edit', layout: [] });
    send('design.apply', stored);
    edits.mockClear();
    send('editor.arena', { phase: 'close', layout: [] });
    expect(edits).toHaveBeenCalledExactlyOnceWith(4, atPath);
    runtime.dispose();
  });
});
