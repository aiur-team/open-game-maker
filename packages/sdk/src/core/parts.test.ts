import { expect, it } from 'vitest';
import { reportParts } from './parts.js';

it('reports current screen parts and only removes its own hook', () => {
  const target = window as Window & {
    __gmParts?: () => Record<string, { x: number; y: number; w: number; h: number }>;
  };
  let x = 1;
  const dispose = reportParts(() => ({ board: { x, y: 2, w: 3, h: 4 } }));
  x = 5;
  expect(target.__gmParts?.().board?.x).toBe(5);
  const disposeNext = reportParts(() => ({}));
  dispose();
  expect(target.__gmParts).toBeDefined();
  disposeNext();
  expect(target.__gmParts).toBeUndefined();
});
