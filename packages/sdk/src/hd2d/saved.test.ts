import type { ControlDecl, Envelope } from '@ogm/contracts';
import { OrthographicCamera, Scene, type WebGLRenderer } from 'three';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { boot } from '../core/boot.js';
import { linkedHd2d } from '../core/hd2d-link.js';
import { createCounterGame } from '../test/fixtures/counter-game.js';

const lit = vi.hoisted(() => ({ with: [] as unknown[] }));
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
const idle = (...keys: string[]) => Object.fromEntries(keys.map((key) => [key, () => {}]));
vi.mock('./lighting/index.js', () => ({
  createLighting: (_: unknown, lighting: unknown) => {
    lit.with.push(lighting);
    return {
      ...idle('setConditions', 'setQuality', 'update', 'dispose'),
      apply: (next: unknown) => lit.with.push(next),
    };
  },
}));
vi.mock('./focus/index.js', () => ({
  createFocus: () => idle('configure', 'setAtmosphere', 'setQuality', 'update', 'dispose'),
}));
vi.mock('./particles/index.js', () => ({
  createParticles: () => ({
    ...idle('setWind', 'setQuality', 'update', 'dispose'),
    emitterCount: 0,
    emit: () => idle('setPosition', 'setIntensity', 'setEffect', 'stop', 'dispose'),
  }),
}));

const { createHd2d } = await import('./create.js');
const { HD2D_FOREST_DEFAULTS: OWN } = await import('./scene.js');

const lights = {
  id: 'look.scenes',
  label: 'Light',
  scope: 'global',
  path: '/globals/looks',
  widget: { kind: 'hd2d' },
  default: {},
} satisfies ControlDecl;
const inColour = (color: string) => ({
  ...OWN,
  lighting: { ...OWN.lighting, ambient: { color, intensity: 1 } },
});
const RED = inColour('#aa2020');
const BLUE = inColour('#2020aa');

const forest = (id = 'forest') =>
  createHd2d({ three: { renderer: {} as WebGLRenderer, scene: new Scene(), camera: new OrthographicCamera() } }, OWN, {
    id,
  });

let rev = 0;
const send = (t: string, payload: unknown) =>
  bridge.onMessage!({ v: 1, id: `host-${t}-${++rev}`, t, payload } as Envelope<string, unknown>);
const design = (globals: Record<string, unknown>, ...changed: string[]) =>
  send('design.apply', {
    rev: rev + 1,
    doc: { globals, entities: {} },
    patches: changed.map((id) => ({ op: 'add', path: ['globals', id], value: globals[id] })),
  });
const save = (value: unknown) => design({ 'look.scenes': value }, 'look.scenes');

async function start() {
  const { module, metrics } = createCounterGame();
  module.controls = [...module.controls, lights];
  const pending = boot(module, { hostOrigin: 'https://app.test', headless: true });
  await vi.waitFor(() => expect(bridge.onMessage).toBeTypeOf('function'));
  send('hello', { protocol: 1, capabilities: [], mode: 'edit', build: 'draft', playerIndex: 0 });
  const runtime = await pending;
  return { runtime, metrics };
}

describe("a scene's saved light", () => {
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  beforeEach(() => {
    lit.with.length = 0;
    bridge.onMessage = undefined;
    bridge.send.mockReset();
    warn.mockClear();
  });

  it('is what a scene starts with, when the design came first', async () => {
    const { runtime, metrics } = await start();
    save({ forest: RED });
    const scene = forest();
    expect(lit.with).toEqual([RED.lighting]);
    /* A light is no change to the game: applying a design can end a run. */
    expect(metrics.applyCalls).toBe(0);
    scene.dispose();
    runtime.dispose();
  });

  it('reaches a scene that runs, and taking it off gives the game its own light back', async () => {
    const { runtime } = await start();
    const scene = forest();
    const town = forest('town');
    lit.with.length = 0;
    save({ forest: RED });
    expect(lit.with).toEqual([RED.lighting]);
    save({});
    expect(lit.with.at(-1)).toEqual(OWN.lighting);
    expect(lit.with).toHaveLength(2);
    scene.dispose();
    save({ forest: BLUE });
    expect(lit.with).toHaveLength(2);
    town.dispose();
    runtime.dispose();
  });

  it('that this SDK cannot read warns once, and the scene has its own', async () => {
    const { runtime } = await start();
    save({ forest: { ...RED, glow: 3 } });
    const scene = forest();
    expect(lit.with).toEqual([OWN.lighting]);
    design({ 'look.scenes': { forest: { ...RED, glow: 3 } }, speed: 2 }, 'speed');
    expect(warn).toHaveBeenCalledOnce();
    expect(warn.mock.calls[0]![0]).toContain('"forest"');
    scene.dispose();
    runtime.dispose();
  });

  it('leaves what the editor is showing while something else changes', async () => {
    const { runtime } = await start();
    const scene = forest();
    save({ forest: RED });
    send('hd2d.apply', { doc: BLUE });
    design({ 'look.scenes': { forest: RED }, speed: 2 }, 'speed');
    expect(lit.with.at(-1)).toEqual(BLUE.lighting);
    expect(linkedHd2d()!.state()).toEqual({ doc: BLUE, id: 'forest', base: OWN });
    scene.dispose();
    runtime.dispose();
  });

  it('is not for a scene without an id, nor for the next game', async () => {
    const { runtime } = await start();
    save({ forest: RED });
    const unnamed = createHd2d(
      { three: { renderer: {} as WebGLRenderer, scene: new Scene(), camera: new OrthographicCamera() } },
      OWN,
    );
    expect(linkedHd2d()!.state()).toEqual({ doc: OWN });
    unnamed.dispose();
    runtime.dispose();
    bridge.onMessage = undefined;
    const next = await start();
    const scene = forest();
    expect(lit.with).toEqual([OWN.lighting, OWN.lighting]);
    scene.dispose();
    next.runtime.dispose();
  });
});
