// @vitest-environment jsdom
import { test } from 'vitest';

import { mgbaV1Conformance } from '../../sdk/test/shim-mgba-conformance.js';
import { registerShimConformance } from '../src/shims/conformance.js';

registerShimConformance(test, mgbaV1Conformance);
