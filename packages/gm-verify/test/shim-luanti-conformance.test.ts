import { test } from 'vitest';

import { luantiV1Conformance } from '../../sdk/test/shim-luanti-conformance.js';
import { registerShimConformance } from '../src/shims/conformance.js';

const supported = new Set(['boot.after-render', 'save.round-trip', 'teardown.releases']);
const unsupported = new Set([
  'input.once',
  'pause.owned',
  'pause.frozen',
  'audio.settings',
  'stage.reject-before-output',
]);
const selected = Object.assign(
  (title: string, run: () => Promise<void>) => {
    const name = title.slice(title.lastIndexOf(' ') + 1);
    if (supported.has(name)) return test(title, run);
    if (unsupported.has(name)) return test.skip(title, run);
    return test(title, () => {
      throw new Error(`Unclassified shim conformance check: ${name}`);
    });
  },
  { skip: test.skip },
);
registerShimConformance(selected, luantiV1Conformance);
