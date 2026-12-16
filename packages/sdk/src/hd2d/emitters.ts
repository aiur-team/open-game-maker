import type { ParticleEffect, ParticleHandle, Particles } from './particles/index.js';
import { PARTICLE_LIMITS } from './particles/schema.js';
import { emitterEffect, emitterSchema, type Hd2dEmitter } from './scene.js';

export interface Hd2dEmitterHandle {
  /** Moves future particles without moving the existing cloud. */
  setPosition(at: Hd2dEmitter['at']): void;
  /** Changes runtime values without replacing the editor's authored document. */
  configure(changes: Partial<Hd2dEmitter>): void;
}

interface Entry {
  handle: Hd2dEmitterHandle;
  effect(): ParticleEffect;
  rename(index: number): void;
  dispose(): void;
}

const different = (a: unknown, b: unknown) => JSON.stringify(a) !== JSON.stringify(b);

function createEntry(
  driver: Particles,
  effects: Record<string, ParticleEffect>,
  index: number,
  value: Hd2dEmitter,
): Entry {
  let current = value;
  let name = String(index);
  let alive = true;
  effects[name] = emitterEffect(value);
  const inner: ParticleHandle = driver.emit(name, { at: value.at, intensity: value.density ?? 1 });
  const configure = (changes: Partial<Hd2dEmitter>) => {
    if (!alive) return;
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
  return {
    handle: { configure, setPosition: (at) => configure({ at }) },
    effect: () => emitterEffect(current),
    rename: (index) => {
      name = String(index);
    },
    dispose: () => {
      alive = false;
      inner.dispose();
    },
  };
}

/** Match unchanged documents first so removing or reordering emitters keeps their running handles. */
function matchEntries(authored: Hd2dEmitter[], next: Hd2dEmitter[]): (number | undefined)[] {
  const matches: (number | undefined)[] = Array(next.length).fill(undefined);
  const used = new Set<number>();
  next.forEach((value, index) => {
    const match = authored.findIndex((previous, oldIndex) => !used.has(oldIndex) && !different(value, previous));
    if (match >= 0) {
      matches[index] = match;
      used.add(match);
    }
  });
  const candidates = next.flatMap((value, index) =>
    matches[index] !== undefined
      ? []
      : authored.flatMap((previous, oldIndex) =>
          used.has(oldIndex)
            ? []
            : [
                {
                  index,
                  oldIndex,
                  changes:
                    Number(value.preset !== previous.preset) +
                    Number(different(value.at, previous.at)) +
                    Number(different(value.area, previous.area)) +
                    Number(value.density !== previous.density),
                },
              ],
        ),
  );
  candidates.sort((a, b) => a.changes - b.changes || Math.abs(a.index - a.oldIndex) - Math.abs(b.index - b.oldIndex));
  for (const { index, oldIndex } of candidates) {
    if (matches[index] !== undefined || used.has(oldIndex)) continue;
    matches[index] = oldIndex;
    used.add(oldIndex);
  }
  return matches;
}

function authoredChanges(previous: Hd2dEmitter, value: Hd2dEmitter): Partial<Hd2dEmitter> {
  const changes: Partial<Hd2dEmitter> = {};
  if (different(value.at, previous.at)) changes.at = value.at;
  if (different(value.area, previous.area)) changes.area = value.area;
  if (value.preset !== previous.preset) changes.preset = value.preset;
  if (value.density !== previous.density) changes.density = value.density;
  return changes;
}

export function createSceneEmitters(
  driver: Particles,
  effects: Record<string, ParticleEffect>,
  initial: Hd2dEmitter[],
) {
  const entries: Entry[] = [];
  const handles: Hd2dEmitterHandle[] = [];
  let authored: Hd2dEmitter[] = [];

  const assertCapacity = (next: Hd2dEmitter[]) => {
    if (driver.emitterCount - entries.length + next.length > PARTICLE_LIMITS.emitters)
      throw new RangeError(`particle emitter limit is ${PARTICLE_LIMITS.emitters}`);
  };
  const apply = (next: Hd2dEmitter[]) => {
    assertCapacity(next);
    const matches = matchEntries(authored, next);
    const retained = new Set(matches.filter((index): index is number => index !== undefined));
    entries.forEach((entry, index) => {
      if (!retained.has(index)) entry.dispose();
      delete effects[String(index)];
    });
    const updated = next.map((value, index) => {
      const oldIndex = matches[index];
      if (oldIndex === undefined) return createEntry(driver, effects, index, value);
      const entry = entries[oldIndex]!;
      entry.rename(index);
      const changes = authoredChanges(authored[oldIndex]!, value);
      if (Object.keys(changes).length) entry.handle.configure(changes);
      effects[String(index)] = entry.effect();
      return entry;
    });
    entries.splice(0, entries.length, ...updated);
    handles.splice(0, handles.length, ...updated.map((entry) => entry.handle));
    authored = next;
  };
  apply(initial);
  return { handles, assertCapacity, apply };
}
