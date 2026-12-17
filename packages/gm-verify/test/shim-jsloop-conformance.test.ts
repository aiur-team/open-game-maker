import { test } from 'vitest';

import { signalDriftConformance } from '../../sdk/test/shim-jsloop-conformance.js';
import { registerShimConformance } from '../src/shims/conformance.js';

registerShimConformance(test, signalDriftConformance);
