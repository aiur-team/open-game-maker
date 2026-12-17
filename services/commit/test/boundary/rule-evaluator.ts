import { evaluateRules } from '../../src/boundary/evaluate.js';
import type { BoundaryInput } from '../../src/boundary/types.js';

export type { BoundaryFile, BoundaryInput } from '../../src/boundary/index.js';
export const evaluateDiff = (value: Omit<BoundaryInput, 'mode'>) => evaluateRules({ ...value, mode: 'diff' });
export const evaluateTree = (value: Omit<BoundaryInput, 'mode'>) => evaluateRules({ ...value, mode: 'tree' });
