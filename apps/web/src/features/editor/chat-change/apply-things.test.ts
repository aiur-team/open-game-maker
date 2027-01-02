import { describe, expect, it, vi } from 'vitest';

import { ThingStep, type OfferedThingStep, type Thing } from '@ogm/contracts/browser';

import type { PlacedThing } from '../tools/placed-things';
import { applyThings, type ThingsTools } from './apply-things';

type Fake = { kind: string; thing?: Thing; data?: Record<string, unknown> };

function tools(placed: Record<string, Fake>) {
  const thing = (id: string | undefined) => {
    const found = id === undefined ? undefined : placed[id];
    return found && ({ id, kind: found.kind, thing: found.thing ?? {}, data: found.data ?? {} } as PlacedThing);
  };
  const ids = Object.keys(placed);
  return {
    all: (kind?: string) => ids.filter((id) => kind === undefined || placed[id]!.kind === kind),
    thing,
    marked: (is: (thing: Thing) => boolean) => ids.filter((id) => is(placed[id]!.thing ?? {})),
    remove: vi.fn(),
    set: vi.fn(),
    copy: vi.fn(),
    moveBeside: vi.fn(async () => true),
  } satisfies ThingsTools;
}

const step = (raw: object, extra: Partial<OfferedThingStep> = {}): OfferedThingStep => ({
  ...ThingStep.parse(raw),
  label: 'Goblin',
  ...extra,
});

describe('chat changes of placed things (#4482)', () => {
  const two = { g1: { kind: 'goblin' }, g2: { kind: 'goblin' }, t1: { kind: 'torch', thing: { tags: ['lit'] } } };

  it('colours only the marked one, as one action', async () => {
    const things = tools(two);
    expect(
      await applyThings(things, step({ look: { tint: '#2f6bff' }, who: { marks: [1] } }, { ids: ['g2'] })),
    ).toEqual({
      did: 'look',
      ids: ['g2'],
      field: 'tint',
      to: '#2f6bff',
    });
    expect(things.set).toHaveBeenCalledOnce();
    expect(things.set).toHaveBeenCalledWith(['g2'], { thing: { tint: '#2f6bff' } });
  });

  it('finds a kind and a tag, and never guesses who "the big one" is', async () => {
    const things = tools(two);
    expect((await applyThings(things, step({ remove: true, who: { kind: 'goblin' } })))?.ids).toEqual(['g1', 'g2']);
    expect((await applyThings(things, step({ copy: { times: 1 }, who: { tag: 'lit' } })))?.ids).toEqual(['t1']);
    expect(await applyThings(things, step({ remove: true, who: { ask: true } }))).toBeUndefined();
    // A marked thing that is gone since: not a part of "these".
    expect(
      await applyThings(things, step({ remove: true, who: { marks: [1, 2] } }, { ids: ['g1', 'gone'] })),
    ).toBeUndefined();
    expect(things.remove).toHaveBeenCalledOnce();
  });

  it('makes two more beside another marked thing in one action, and none beside a mark that is gone', async () => {
    const things = tools(two);
    const more = { copy: { times: 2 }, who: { marks: [1] }, near: { marks: [2] } };
    expect(await applyThings(things, step(more, { ids: ['g1'], nearId: 't1' }))).toEqual({ did: 'copy', ids: ['g1'] });
    expect(things.copy).toHaveBeenCalledExactlyOnceWith(['g1'], { times: 2, near: 't1' });
    expect(await applyThings(things, step(more, { ids: ['g1'], nearId: 'gone' }))).toBeUndefined();
  });

  it('moves things beside a marked one, never without a mark, and keeps a locked one', async () => {
    const things = tools({ ...two, t2: { kind: 'torch', thing: { locked: true } } });
    const there = { move: true, who: { kind: 'torch' }, near: { marks: [1] } };
    expect(await applyThings(things, step(there, { nearId: 'g1' }))).toEqual({
      did: 'move',
      ids: ['t1'],
      kept: ['t2'],
    });
    expect(things.moveBeside).toHaveBeenCalledExactlyOnceWith(['t1'], 'g1');
    expect(await applyThings(things, step(there, { nearId: 'gone' }))).toBeUndefined();
    things.moveBeside.mockResolvedValueOnce(false);
    expect((await applyThings(things, step(there, { nearId: 'g1' })))?.ids, 'no room: nothing moved').toEqual([]);
    // Not beside itself.
    expect(await applyThings(things, step(there, { nearId: 't1' }))).toBeUndefined();
    expect(ThingStep.safeParse({ move: true, who: { kind: 'torch' } }).success).toBe(false);
  });

  it('keeps a locked thing and a thing without the field, and says which', async () => {
    const things = tools({
      a: { kind: 'goblin', data: { health: 4 } },
      b: { kind: 'goblin', thing: { locked: true }, data: { health: 4 } },
      c: { kind: 'goblin' },
    });
    expect(await applyThings(things, step({ remove: true, who: { kind: 'goblin' } }))).toEqual({
      did: 'remove',
      ids: ['a', 'c'],
      kept: ['b'],
    });
    expect(await applyThings(things, step({ value: { field: 'health', times: 2 }, who: { kind: 'goblin' } }))).toEqual({
      did: 'value',
      ids: ['a', 'b'],
      field: 'health',
      to: 8,
      kept: ['c'],
    });
    const [, change] = things.set.mock.calls[0]! as [string[], { data: (now: object) => object }];
    expect(change.data({ health: 4, speed: 1 })).toEqual({ health: 8, speed: 1 });
  });
});
