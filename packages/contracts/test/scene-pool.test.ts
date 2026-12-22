import { describe, expect, it } from 'vitest';

import { ScenePoolSchema } from '../src/scene.js';

const head = {
  rev: 1,
  doc: { schemaVersion: 1, game: 'game', scene: 'room', packAdapter: 'models-3d', layers: {}, objects: {}, hd2d: {} },
};

describe('published scene pools', () => {
  it('rejects uncommitted heads and duplicate scene ids', () => {
    expect(ScenePoolSchema.safeParse({ version: 1, scenes: [head] }).success).toBe(true);
    expect(ScenePoolSchema.safeParse({ version: 1, scenes: [{ ...head, rev: 0 }] }).success).toBe(false);
    expect(ScenePoolSchema.safeParse({ version: 1, scenes: [head, head] }).success).toBe(false);
  });

  it("keeps the creator's values for a scene beside it", () => {
    const fields = { type: 'room', floors: [2, 3], chance: 35 };
    const pool = { version: 1, scenes: [{ ...head, fields }] };
    expect(ScenePoolSchema.parse(pool)).toEqual(pool);
    expect(ScenePoolSchema.safeParse({ version: 1, scenes: [{ ...head, name: 'Crypt hall' }] }).success).toBe(false);
  });
});
