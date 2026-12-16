import { describe, expect, it } from 'vitest';

import { blurForDepth, DEFAULT_FOCUS } from '../focus/index.js';
import { FIXTURE_SKY, FIXTURE_WASH } from '../fixture/sky-preset.js';
import { sampleShaftIntensity } from '../lighting/index.js';
import { createParticleDriver, moteLook, MOTE_SHADE, type ParticleBackend } from './create.js';
import { PARTICLE_PRESETS } from './presets.js';

const look = new Float64Array(2);

/** A backend that records what the driver draws; screen space is pool x/y over a 10-unit view, 10 px per unit. */
function recorder() {
  const drawn: { family: number; x: number; y: number; z: number; size: number; alpha: number; color: number }[] = [];
  const backend: ParticleBackend = {
    begin: () => (drawn.length = 0),
    screen(x, y, _z, out) {
      out[0] = x / 10;
      out[1] = y / 10;
      out[2] = 10;
    },
    draw: (family, _slot, x, y, z, _rot, size, alpha, color) => drawn.push({ family, x, y, z, size, alpha, color }),
    end() {},
    dispose() {},
  };
  return { backend, drawn };
}

describe('live particle controls', () => {
  it('accepts a valid large preset seed when changing an existing effect', () => {
    const { backend } = recorder();
    const particles = createParticleDriver(backend);
    const handle = particles.emit('forest-leaves', { at: [0, 0, 0] });
    expect(() =>
      handle.setEffect({ ...PARTICLE_PRESETS['forest-leaves']!, seed: Number.MAX_SAFE_INTEGER }),
    ).not.toThrow();
  });

  it('preserves the existing cloud when its emitter moves or changes effect', () => {
    const { backend, drawn } = recorder();
    const particles = createParticleDriver(backend);
    const handle = particles.emit('forest-leaves', { at: [0, 0, 0] });
    particles.update(0);
    const before = drawn.length;
    expect(before).toBeGreaterThan(0);

    handle.setPosition([100, 0, 0]);
    handle.setEffect(PARTICLE_PRESETS['campfire-embers']!);
    for (let ms = 1000 / 60; ms <= 500; ms += 1000 / 60) particles.update(ms);
    expect(drawn.some((p) => p.family === 0 && p.x < 20)).toBe(true);
    expect(drawn.some((p) => p.family === 1 && p.x > 90)).toBe(true);

    particles.setQuality('low');
    particles.update(520);
    expect(drawn.length).toBeGreaterThan(0);
    expect(drawn.every((p) => p.x > 90)).toBe(true);
  });

  it('keeps particles visible at the reduced minimal tier', () => {
    const { backend } = recorder();
    const particles = createParticleDriver(backend, { quality: 'minimal' });
    particles.emit('forest-leaves', { at: [0, 0, 0] });
    particles.update(0);
    expect(particles.drawn).toBeGreaterThan(0);
    const high = createParticleDriver(recorder().backend, { quality: 'high' });
    high.emit('forest-leaves', { at: [0, 0, 0] });
    high.update(0);
    expect(particles.drawn).toBeLessThan(high.drawn);
  });

  it('colors a replacement particle from its new preset even at the same position', () => {
    const { backend, drawn } = recorder();
    const effect = {
      ...PARTICLE_PRESETS['forest-leaves']!,
      emitter: { shape: 'point' as const },
      palette: ['#ff0000'],
      rate: 60,
      lifetime: [1 / 60, 1 / 60] as [number, number],
      velocity: { x: [0, 0] as [number, number], y: [0, 0] as [number, number], z: [0, 0] as [number, number] },
      gravity: [0, 0, 0] as [number, number, number],
      windResponse: 0,
    };
    const particles = createParticleDriver(backend, { effects: { point: effect } });
    const handle = particles.emit('point', { at: [0, 0, 0] });
    particles.update(0);
    expect(drawn[0]!.color).toBe(0xff0000);
    handle.setEffect({ ...effect, palette: ['#0000ff'] });
    particles.update(1000 / 60);
    expect(drawn[0]!.color).toBe(0x0000ff);
  });

  it('keeps a second soft emitter visible while the first emitter area is repeatedly edited', () => {
    const { backend, drawn } = recorder();
    const particles = createParticleDriver(backend);
    const first = particles.emit('forest-leaves', { at: [0, 0, 0], intensity: 4 });
    particles.emit('forest-motes', { at: [100, 0, 0] });
    particles.update(0);
    const embers = PARTICLE_PRESETS['campfire-embers']!;
    for (let frame = 1; frame <= 300; frame += 1) {
      first.setEffect({ ...embers, emitter: { shape: 'box', size: [frame % 2 ? 0.1 : 0.2, 0, 0] } });
      particles.update((frame * 1000) / 60);
    }
    expect(drawn.filter((particle) => particle.family === 1 && particle.x > 90).length).toBeGreaterThan(10);
  });
});

describe('moteLook', () => {
  it("follows the lighting core's shaft intensity: dim outside shafts, full inside", () => {
    const options = { lighting: FIXTURE_WASH };
    const samples: { light: number; alpha: number }[] = [];
    for (let x = 0; x <= 1; x += 0.01) {
      moteLook(options, x, 0.2, 1000, 10, 1, look);
      samples.push({ light: sampleShaftIntensity(FIXTURE_WASH, x, 0.2, 1000), alpha: look[1]! });
    }
    // The sweep must cross both a shaft and the shadow between shafts, or it proves nothing.
    expect(Math.max(...samples.map((s) => s.light))).toBeGreaterThan(0.3);
    expect(Math.min(...samples.map((s) => s.light))).toBe(0);
    for (const { light, alpha } of samples) expect(alpha).toBeCloseTo(MOTE_SHADE + (1 - MOTE_SHADE) * light, 6);
  });

  // Short beams are laid out across the real screen: on a portrait phone a mote must brighten where the beam is drawn.
  it('takes its light from the beams at the screen shape the backend reports', () => {
    const portrait = 390 / 844;
    let differs = false;
    for (let x = 0; x <= 1; x += 0.02) {
      const light = sampleShaftIntensity(FIXTURE_SKY, x, 0.2, 1000, portrait);
      moteLook({ lighting: FIXTURE_SKY }, x, 0.2, 1000, 10, 1, look, portrait);
      expect(look[1]).toBeCloseTo(MOTE_SHADE + (1 - MOTE_SHADE) * light, 6);
      if (Math.abs(light - sampleShaftIntensity(FIXTURE_SKY, x, 0.2, 1000)) > 0.05) differs = true;
    }
    expect(differs).toBe(true);

    // The driver passes the backend's screen shape on: the same motes, drawn portrait and with no shape reported.
    const run = (aspect?: number) => {
      const { backend, drawn } = recorder();
      const screen = backend.screen.bind(backend);
      if (aspect) backend.screen = (x, y, z, out) => (screen(x, y, z, out), (out[3] = aspect));
      const particles = createParticleDriver(backend, { lighting: FIXTURE_SKY, quality: 'high' });
      particles.emit('forest-motes', { at: [3, 2, 0] });
      particles.update(1000);
      return drawn.filter((particle) => particle.family === 1);
    };
    const tall = run(portrait);
    const wide = run();
    expect(tall.length).toBeGreaterThan(0);
    const shade = (x: number, y: number, aspect?: number) =>
      MOTE_SHADE + (1 - MOTE_SHADE) * sampleShaftIntensity(FIXTURE_SKY, x / 10, y / 10, 1000, aspect);
    let changed = false;
    tall.forEach((mote, index) => {
      const other = wide[index]!;
      expect(mote.alpha / shade(mote.x, mote.y, portrait)).toBeCloseTo(other.alpha / shade(other.x, other.y), 6);
      if (Math.abs(mote.alpha - other.alpha) > 1e-6) changed = true;
    });
    expect(changed).toBe(true);
  });

  it('grows and fades an out-of-focus mote by the focus core blur, and leaves the focal one alone', () => {
    const focus = { config: DEFAULT_FOCUS, depth: 0.7 };
    moteLook({ focus }, 0.5, 0.7, 0, 10, 1, look);
    expect([look[0], look[1]]).toEqual([10, 1]);

    const blur = blurForDepth(DEFAULT_FOCUS, 0.1, 0.7);
    expect(blur).toBeGreaterThan(0);
    moteLook({ focus }, 0.5, 0.1, 0, 10, 1, look);
    expect(look[0]).toBeCloseTo(10 + 2 * blur, 6);
    expect(look[1]).toBeLessThan(1);
  });

  it('keeps every mote sharp when focus quality is off', () => {
    moteLook({ focus: { config: { ...DEFAULT_FOCUS, quality: 'off' }, depth: 0.7 } }, 0.5, 0.1, 0, 10, 1, look);
    expect([look[0], look[1]]).toEqual([10, 1]);
  });
});

describe('createParticleDriver', () => {
  it('starts prewarmed, so an ambient effect is already in the air on the first frame', () => {
    const { backend, drawn } = recorder();
    const particles = createParticleDriver(backend);
    particles.emit('forest-leaves', { at: [5, 5, 0] });
    particles.update(0);
    expect(drawn.length).toBeGreaterThan(20);
    expect(particles.drawn).toBe(drawn.length);
  });

  it('keeps each leaf its palette colour while the core repacks its slots', () => {
    const { backend, drawn } = recorder();
    const particles = createParticleDriver(backend);
    particles.emit('forest-leaves', { at: [5, 5, 0] });
    const palette = PARTICLE_PRESETS['forest-leaves']!.palette!.map((hex) => Number.parseInt(hex.slice(1), 16));
    let previous: typeof drawn = [];
    let changed = 0;
    for (let ms = 0; ms <= 3000; ms += 1000 / 60) {
      particles.update(ms);
      for (const leaf of drawn) {
        expect(palette).toContain(leaf.color);
        // The same leaf one frame later sits within a frame's motion of where it was; skip leaves passing each other.
        const before = previous.filter(
          (p) => Math.abs(p.x - leaf.x) < 0.14 && Math.abs(p.y - leaf.y) < 0.14 && Math.abs(p.z - leaf.z) < 0.14,
        );
        if (before.length === 1 && before[0]!.color !== leaf.color) changed += 1;
      }
      previous = drawn.map((entry) => ({ ...entry }));
    }
    expect(changed).toBe(0);
  });

  it('draws at most half the particles at low quality that it draws at high', () => {
    for (let seed = 1; seed <= 12; seed += 1) {
      const counts = (['high', 'low'] as const).map((quality) => {
        const { backend } = recorder();
        const particles = createParticleDriver(backend, { quality, seed });
        particles.emit('forest-leaves', { at: [5, 5, 0] });
        particles.emit('forest-motes', { at: [5, 5, 0] });
        particles.update(0);
        particles.update(2000);
        return particles.drawn;
      });
      expect(counts[1]).toBeGreaterThan(0);
      expect(counts[1]).toBeLessThanOrEqual(counts[0]! / 2);
    }
  });

  it('draws nothing at quality off, and restarts live emitters when the tier changes', () => {
    const { backend } = recorder();
    const particles = createParticleDriver(backend, { quality: 'off' });
    particles.emit('forest-leaves', { at: [5, 5, 0] });
    particles.update(0);
    expect(particles.drawn).toBe(0);
    particles.setQuality('high');
    particles.update(16);
    expect(particles.drawn).toBeGreaterThan(0);
  });

  it('frees a stopped emitter once its particles are gone, so the emitter limit is not used up', () => {
    const { backend } = recorder();
    const particles = createParticleDriver(backend);
    const handles = Array.from({ length: 8 }, () => particles.emit('campfire-embers', { at: [5, 5, 0] }));
    expect(() => particles.emit('campfire-embers', { at: [5, 5, 0] })).toThrow(RangeError);
    handles[0]!.stop();
    particles.update(0);
    // Embers live at most 1.8 s; step past that at 60 fps.
    for (let ms = 0; ms <= 2500; ms += 1000 / 60) particles.update(ms);
    expect(() => particles.emit('campfire-embers', { at: [5, 5, 0] })).not.toThrow();
  });

  it('is deterministic for a seed and differs across seeds', () => {
    const run = (seed: number) => {
      const { backend, drawn } = recorder();
      const particles = createParticleDriver(backend, { seed });
      particles.emit('forest-motes', { at: [5, 5, 0] });
      particles.update(0);
      particles.update(500);
      return drawn.map((entry) => [entry.x, entry.y, entry.alpha]);
    };
    expect(run(7)).toEqual(run(7));
    expect(run(7)).not.toEqual(run(8));
  });
});
