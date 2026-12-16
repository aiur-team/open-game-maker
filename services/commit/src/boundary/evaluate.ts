import type { BoundaryVerdict } from '@ogm/contracts';

import { summarizeBoundaryVerdict } from '../result.js';
import { denylistRule } from './rules/denylist.js';
import { gameFolderRule } from './rules/game-folder.js';
import { pathRule } from './rules/path.js';
import { piiRule } from './rules/pii.js';
import { rightsRule } from './rules/rights.js';
import { secretRule } from './rules/secret.js';
import { sizeRule } from './rules/size.js';
import { vendoredRule } from './rules/vendored.js';
import type { BoundaryInput, BoundaryRule } from './types.js';

export const boundaryRules: readonly BoundaryRule[] = [
  pathRule,
  gameFolderRule,
  sizeRule,
  denylistRule,
  secretRule,
  piiRule,
  vendoredRule,
  rightsRule,
];

export function evaluateBoundary(
  input: BoundaryInput,
  rules: readonly BoundaryRule[] = boundaryRules,
): BoundaryVerdict {
  const reasons = rules.flatMap((rule) => rule(input));
  const verdict = { allowed: reasons.length === 0, reasons };
  return input.reportAllFindings ? verdict : summarizeBoundaryVerdict(verdict);
}

export function evaluateDiff(input: Omit<BoundaryInput, 'mode'>): BoundaryVerdict {
  return evaluateBoundary({ ...input, mode: 'diff' });
}

export function evaluateTree(input: Omit<BoundaryInput, 'mode'>): BoundaryVerdict {
  return evaluateBoundary({ ...input, mode: 'tree' });
}
