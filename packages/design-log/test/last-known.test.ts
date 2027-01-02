import type { DesignDoc } from '@ogm/contracts';
import { describe, expect, it } from 'vitest';

import { docDelta, externalSideDelta, lastKnown } from '../src/index.js';

const thing = (x: number, hp = 1) => ({ prefab: 'goblin', transform: { x, y: 0 }, props: { hp } });
const doc = (globals: Record<string, unknown>, entities: Record<string, unknown> = {}) =>
  ({ schemaVersion: 1, globals, entities }) as unknown as DesignDoc;
/** What is taken without a question, and what is asked. */
function met(last: DesignDoc[], offered: DesignDoc, target: DesignDoc, own: DesignDoc[] = []) {
  const base = lastKnown({ last, own }, offered, target);
  const news = docDelta(base, offered);
  const changed = externalSideDelta(base, target, news);
  const paths = Object.keys(news);
  return { taken: paths.filter((path) => !(path in changed)), asked: paths.filter((path) => path in changed) };
}

describe('two games that know several designs of each other', () => {
  it('compares with the only one as before', () => {
    const base = doc({ a: 1, b: 1 });
    expect(lastKnown({ last: [base], own: [] }, doc({ a: 2 }), doc({ b: 2 }))).toEqual(base);
  });

  it('takes no value again that one of them has', () => {
    for (const offered of [1, 2])
      expect(met([doc({ a: 1 }), doc({ a: 2 })], doc({ a: offered }), doc({ a: 9 }))).toEqual({ taken: [], asked: [] });
  });

  it('asks about a new value unless the target has what all of them have', () => {
    const known = [doc({ a: 1 }), doc({ a: 2 })];
    for (const here of [1, 2, 9]) expect(met(known, doc({ a: 5 }), doc({ a: here })).asked).toEqual(['/globals/a']);
    expect(met([doc({ a: 1 }), doc({ a: 1 })], doc({ a: 5 }), doc({ a: 1 })).taken).toEqual(['/globals/a']);
  });

  it('keeps an entity that only one of them has, and asks before a changed one goes', () => {
    const [without, near, far] = [doc({}), doc({}, { g: thing(1) }), doc({}, { g: thing(2) })];
    expect(met([near, without], without, near)).toEqual({ taken: [], asked: [] });
    expect(met([near, far], without, near).asked).toEqual(['/entities/g']);
  });

  it('asks when the original puts back or changes what the maker gave it', () => {
    const [mine, before] = [doc({ a: 4 }, { g: thing(1) }), doc({ a: 9 })];
    for (const offered of [before, doc({ a: 5 })])
      expect(met([mine], offered, mine, [before]).asked).toEqual(['/globals/a', '/entities/g']);
    const moved = doc({}, { g: thing(7) });
    const back = doc({}, { g: thing(1) });
    expect(met([moved], back, moved, [back]).asked).toEqual(['/entities/g/transform/x']);
    expect(met([mine], mine, doc({ a: 7 }), [before])).toEqual({ taken: [], asked: [] });
  });

  it('looks at each value of an entity by itself', () => {
    const known = [doc({}, { g: thing(1) }), doc({}, { g: thing(2) })];
    const offered = doc({}, { g: thing(1, 5) });
    expect(met(known, offered, doc({}, { g: thing(2) })).taken).toEqual(['/entities/g/props/hp']);
  });
});
