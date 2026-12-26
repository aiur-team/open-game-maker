import type { BoundaryVerdict } from '@ogm/contracts';

import { summarizeBoundaryVerdict } from '../result.js';
import { corePinRule } from './core-pin.js';
import { denylistRule } from './rules/denylist.js';
import { gameFolderRule } from './rules/game-folder.js';
import { lockfileLimitRule } from './rules/lockfile-limit.js';
import { derivativeRightsRule, lockTransitionRule } from './rules/lock-transition.js';
import { pathRule } from './rules/path.js';
import { piiRule } from './rules/pii.js';
import { provenanceRule } from './rules/provenance.js';
import { rightsRule } from './rules/rights.js';
import { secretRule } from './rules/secret.js';
import { sizeRule } from './rules/size.js';
import { vendoredRule } from './rules/vendored.js';
import type { BoundaryInput, BoundaryRule } from './types.js';

export const boundaryRules: readonly BoundaryRule[] = [
  lockfileLimitRule,
  pathRule,
  gameFolderRule,
  sizeRule,
  denylistRule,
  secretRule,
  piiRule,
  vendoredRule,
  corePinRule,
  rightsRule,
  derivativeRightsRule,
  lockTransitionRule,
  provenanceRule,
];

/** Evaluate individual rules; host callers must use evaluateBoundary to require inventory evidence. */
export function evaluateRules(input: BoundaryInput, rules: readonly BoundaryRule[] = boundaryRules): BoundaryVerdict {
  const reasons = rules.flatMap((rule) => rule(input));
  const verdict = { allowed: reasons.length === 0, reasons };
  return input.reportAllFindings ? verdict : summarizeBoundaryVerdict(verdict);
}

export function evaluateBoundary(
  input: BoundaryInput,
  rules: readonly BoundaryRule[] = boundaryRules,
): BoundaryVerdict {
  return evaluateRules({ ...input, requireLibraryVerification: true }, rules);
}

export function evaluateDiff(input: Omit<BoundaryInput, 'mode'>): BoundaryVerdict {
  return evaluateBoundary({ ...input, mode: 'diff' });
}

export function evaluateTree(input: Omit<BoundaryInput, 'mode'>): BoundaryVerdict {
  return evaluateBoundary({ ...input, mode: 'tree' });
}
