import { describe, expect, it } from 'vitest';

import type { GameManifest } from '@ogm/contracts';

import { apply } from '../src/apply.js';
import { docDelta, planMerge } from '../src/merge.js';
import { baseDoc, ids } from './helpers.js';

const entityB = 'e_01BX5ZZKBKACTAV9WEVGEMMVRZ';
const manifest = { controls: [], overrides: { aliases: {}, retired: [] } } as unknown as GameManifest;

describe('docDelta', () => {
  it('finds every change without a log, so that the merged design is the later one', () => {
    const before = baseDoc();
    before.globals['nested'] = { a: 1, b: [1, 2] };
    const after = structuredClone(before);
    after.globals['nested'] = { a: 1, b: [1, 3], c: true };
    after.globals['new'] = 5;
    after.entities[entityB] = structuredClone(after.entities[ids.entity]!);
    delete after.entities[ids.entity];
    const delta = docDelta(before, after);
    expect(Object.keys(delta).sort()).toEqual(
      [
        '/globals/nested/b',
        '/globals/nested/c',
        '/globals/new',
        `/entities/${ids.entity}`,
        `/entities/${entityB}`,
      ].sort(),
    );
    expect(delta[`/entities/${ids.entity}`]).toBe('deleted');
    const plan = planMerge({
      baseDoc: before,
      ours: delta,
      theirs: {},
      oursManifest: manifest,
      theirsManifest: manifest,
    });
    expect(plan.conflicts).toEqual([]);
    expect(apply(before, plan.auto)).toEqual(after);
    expect(docDelta(before, before)).toEqual({});
  });
});
