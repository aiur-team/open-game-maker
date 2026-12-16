import type { ParticleEffect, ParticleHandle, Particles } from './particles/index.js';
import { emitterEffect, emitterSchema, type Hd2dEmitter } from './scene.js';

export interface Hd2dEmitterHandle {
  /** Moves future particles without moving the existing cloud. */
  setPosition(at: Hd2dEmitter['at']): void;
  /** Changes runtime values without replacing the editor's authored document. */
  configure(changes: Partial<Hd2dEmitter>): void;
}

interface Entry {
  handle: Hd2dEmitterHandle;
  inner: ParticleHandle;
  name: string;
}

const different = (a: unknown, b: unknown) => JSON.stringify(a) !== JSON.stringify(b);

function createEntry(
  driver: Particles,
  effects: Record<string, ParticleEffect>,
  index: number,
  value: Hd2dEmitter,
): Entry {
  let current = value;
  const name = String(index);
  effects[name] = emitterEffect(value);
  const inner = driver.emit(name, { at: value.at, intensity: value.density ?? 1 });
  const configure = (changes: Partial<Hd2dEmitter>) => {
    const next = emitterSchema.parse({ ...current, ...changes });
    if (different(next.at, current.at)) inner.setPosition(next.at);
    if ((next.density ?? 1) !== (current.density ?? 1)) inner.setIntensity(next.density ?? 1);
    if (next.preset !== current.preset || different(next.area, current.area)) {
      const effect = emitterEffect(next);
      inner.setEffect(effect);
      effects[name] = effect;
    }
    current = next;
  };
  return { inner, name, handle: { configure, setPosition: (at) => configure({ at }) } };
}

/** Reconciles authored edits by index while keeping independent runtime emitter adjustments. */
export function createSceneEmitters(
  driver: Particles,
  effects: Record<string, ParticleEffect>,
  initial: Hd2dEmitter[],
) {
  const entries: Entry[] = [];
  const handles: Hd2dEmitterHandle[] = [];
  let authored: Hd2dEmitter[] = [];

  const apply = (next: Hd2dEmitter[]) => {
    while (entries.length > next.length) {
      const removed = entries.pop()!;
      removed.inner.dispose();
      delete effects[removed.name];
      handles.pop();
    }
    next.forEach((value, index) => {
      const entry = entries[index];
      const previous = authored[index];
      if (!entry || !previous) {
        const created = createEntry(driver, effects, index, value);
        entries.push(created);
        handles.push(created.handle);
        return;
      }
      const changes: Partial<Hd2dEmitter> = {};
      if (different(value.at, previous.at)) changes.at = value.at;
      if (different(value.area, previous.area)) changes.area = value.area;
      if (value.preset !== previous.preset) changes.preset = value.preset;
      if (value.density !== previous.density) changes.density = value.density;
      if (Object.keys(changes).length) entry.handle.configure(changes);
    });
    authored = next;
  };
  apply(initial);
  return { handles, apply };
}
