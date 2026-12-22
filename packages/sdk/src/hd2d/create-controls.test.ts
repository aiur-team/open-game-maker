import { Object3D, OrthographicCamera, Scene, type WebGLRenderer } from 'three';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const calls = vi.hoisted(() => ({ log: [] as string[], created: [] as { kind: string; args: unknown[] }[] }));

function fake(kind: string, args: unknown[]) {
  calls.created.push({ kind, args });
  let emitterCount = 0;
  const record =
    (name: string) =>
    (...values: unknown[]) =>
      calls.log.push(`${kind}.${name}(${values.map((value) => JSON.stringify(value)).join(',')})`);
  return {
    get emitterCount() {
      return emitterCount;
    },
    apply: record('apply'),
    configure: record('configure'),
    setAtmosphere: record('setAtmosphere'),
    setQuality: record('setQuality'),
    setWind: record('setWind'),
    setConditions: record('setConditions'),
    emit(...values: unknown[]) {
      record('emit')(...values);
      emitterCount += 1;
      return {
        setPosition: record('handle.setPosition'),
        setIntensity: record('handle.setIntensity'),
        setEffect: record('handle.setEffect'),
        stop: record('handle.stop'),
        dispose() {
          emitterCount -= 1;
          record('handle.dispose')();
        },
      };
    },
    update: record('update'),
    dispose: record('dispose'),
  };
}

vi.mock('./lighting/index.js', () => ({ createLighting: (...args: unknown[]) => fake('lighting', args) }));
vi.mock('./focus/index.js', () => ({ createFocus: (...args: unknown[]) => fake('focus', args) }));
vi.mock('./particles/index.js', () => ({ createParticles: (...args: unknown[]) => fake('particles', args) }));

const { createHd2d } = await import('./create.js');
const { linkedHd2d } = await import('../core/hd2d-link.js');
const { HD2D_FOREST_DEFAULTS } = await import('./scene.js');

function threeTarget() {
  const scene = new Scene();
  const hero = new Object3D();
  hero.name = 'hero';
  scene.add(hero);
  const renderer = {} as WebGLRenderer;
  return { target: { three: { renderer, scene, camera: new OrthographicCamera() } }, hero };
}

const created = (kind: string) => calls.created.filter((entry) => entry.kind === kind);
const logged = (prefix: string) => calls.log.filter((line) => line.startsWith(prefix));

beforeEach(() => {
  calls.log.length = 0;
  calls.created.length = 0;
});

describe('scene emitter controls', () => {
  it('leaves the editor document and other effects unchanged when capacity is exhausted', () => {
    const hd2d = createHd2d(threeTarget().target, HD2D_FOREST_DEFAULTS);
    for (let index = 0; index < 6; index += 1) hd2d.particles.emit('0', { at: [0, 0, 0] });
    calls.log.length = 0;
    const next = {
      ...HD2D_FOREST_DEFAULTS,
      lighting: { ...HD2D_FOREST_DEFAULTS.lighting, ambient: { color: '#ffffff', intensity: 1 } },
      particles: {
        ...HD2D_FOREST_DEFAULTS.particles,
        emitters: [
          ...HD2D_FOREST_DEFAULTS.particles.emitters,
          { preset: 'forest-leaves', at: [1, 0, 0] as [number, number, number] },
        ],
      },
    };
    expect(() => hd2d.applyScene(next)).toThrow(RangeError);
    expect(linkedHd2d()!.state().doc).toEqual(HD2D_FOREST_DEFAULTS);
    expect(logged('lighting.apply')).toEqual([]);
    expect(hd2d.emitters).toHaveLength(2);
    hd2d.dispose();
  });

  it('updates wind before prewarming an emitter added by the same edit', () => {
    const hd2d = createHd2d(threeTarget().target, HD2D_FOREST_DEFAULTS);
    calls.log.length = 0;
    const wind = { ...HD2D_FOREST_DEFAULTS.particles.wind, strength: 2 };
    hd2d.applyScene({
      ...HD2D_FOREST_DEFAULTS,
      particles: {
        ...HD2D_FOREST_DEFAULTS.particles,
        wind,
        emitters: [...HD2D_FOREST_DEFAULTS.particles.emitters, { preset: 'forest-leaves', at: [1, 0, 0] }],
      },
    });
    expect(calls.log.indexOf(`particles.setWind(${JSON.stringify(wind)})`)).toBeGreaterThanOrEqual(0);
    expect(calls.log.indexOf(`particles.setWind(${JSON.stringify(wind)})`)).toBeLessThan(
      calls.log.findIndex((entry) => entry.startsWith('particles.emit')),
    );
    hd2d.dispose();
  });

  it('keeps runtime motion and density when the editor changes only the preset and area', () => {
    const base = {
      ...HD2D_FOREST_DEFAULTS,
      particles: {
        ...HD2D_FOREST_DEFAULTS.particles,
        emitters: [{ preset: 'forest-leaves', at: [0, 0, 0], density: 0 }],
      },
    } as typeof HD2D_FOREST_DEFAULTS;
    const hd2d = createHd2d(threeTarget().target, base);
    const emitter = hd2d.emitters[0]!;
    emitter.setPosition([12, 0, 0]);
    emitter.configure({ density: 1 });
    calls.log.length = 0;

    const edited = {
      ...base,
      particles: {
        ...base.particles,
        emitters: [
          { ...base.particles.emitters[0]!, preset: 'forest-motes', area: [2, 3, 4] as [number, number, number] },
        ],
      },
    };
    hd2d.applyScene(edited);

    expect(hd2d.emitters[0]).toBe(emitter);
    expect(created('particles')).toHaveLength(1);
    expect(logged('particles.handle.setPosition')).toEqual([]);
    expect(logged('particles.handle.setIntensity')).toEqual([]);
    expect(logged('particles.handle.setEffect')).toHaveLength(1);
    expect(linkedHd2d()!.state().doc).toEqual(edited);
    hd2d.dispose();
  });

  it('rejects invalid runtime edits without changing an emitter', () => {
    const hd2d = createHd2d(threeTarget().target, HD2D_FOREST_DEFAULTS);
    expect(hd2d.emitters).toHaveLength(2);
    calls.log.length = 0;
    expect(() => hd2d.emitters[0]!.configure({ density: -1 })).toThrow();
    expect(logged('particles.handle.')).toEqual([]);
    hd2d.dispose();
  });
});

describe('nested Phaser heroes', () => {
  it('finds a named hero inside nested containers', () => {
    const hero = { name: 'hero', parentContainer: null };
    const world = { name: 'world', list: [{ name: 'actors', list: [hero] }] };
    const scene = { children: { list: [world], getByName: () => null } };
    createHd2d(
      { phaser: { scene: scene as never } },
      { ...HD2D_FOREST_DEFAULTS, focus: { ...HD2D_FOREST_DEFAULTS.focus, hero: 'hero' } },
    );
    expect((created('focus')[0]!.args[0] as { phaser: { hero: unknown } }).phaser.hero).toBe(hero);
  });
});

describe('scene reconfiguration', () => {
  it('applies a running scene in place and removes changed emitters', () => {
    const hd2d = createHd2d(threeTarget().target, HD2D_FOREST_DEFAULTS);
    calls.log.length = 0;
    const lit = { ...HD2D_FOREST_DEFAULTS.lighting, ambient: { color: '#ffffff', intensity: 1 } };
    hd2d.applyScene({ ...HD2D_FOREST_DEFAULTS, lighting: lit });
    expect(logged('lighting.apply')).toEqual([`lighting.apply(${JSON.stringify(lit)})`]);
    expect(created('focus')).toHaveLength(1);
    expect(created('particles')).toHaveLength(1);

    hd2d.applyScene({ ...HD2D_FOREST_DEFAULTS, particles: { ...HD2D_FOREST_DEFAULTS.particles, emitters: [] } });
    expect(logged('particles.handle.dispose')).toHaveLength(2);
    expect(created('particles')).toHaveLength(1);

    hd2d.applyScene({ ...HD2D_FOREST_DEFAULTS, focus: { ...HD2D_FOREST_DEFAULTS.focus, hero: 'hero' } });
    expect(logged('focus.dispose')).toHaveLength(1);
    expect(created('focus')).toHaveLength(2);
  });

  it('configures focus and particles in place at the tier the game is running', () => {
    const hd2d = createHd2d(threeTarget().target, HD2D_FOREST_DEFAULTS, { quality: 'high' });
    hd2d.setQuality('low');
    calls.log.length = 0;
    const focus = { ...HD2D_FOREST_DEFAULTS.focus, strength: 0.2 };
    const atmosphere = { haze: { color: '#9ba99a', distance: 60 } };
    hd2d.applyScene({ ...HD2D_FOREST_DEFAULTS, focus, atmosphere });
    expect(logged('focus.')).toEqual([
      `focus.configure(${JSON.stringify({ ...focus, quality: 'low' })})`,
      `focus.setAtmosphere(${JSON.stringify(atmosphere)})`,
    ]);
    expect(created('focus')).toHaveLength(1);

    hd2d.applyScene({ ...HD2D_FOREST_DEFAULTS, particles: { ...HD2D_FOREST_DEFAULTS.particles, emitters: [] } });
    expect(created('particles')).toHaveLength(1);
  });
});
