import { expect, test } from 'vitest';

import { freecivV1Conformance, freecivV1Fixture } from '../../sdk/test/shim-freeciv-conformance.js';
import { registerShimConformance, runShimConformanceCase } from '../src/shims/conformance.js';

const supported = new Set(['boot.after-render', 'teardown.releases']);
const unsupported = new Set([
  'input.once',
  'pause.owned',
  'pause.frozen',
  'audio.settings',
  'save.round-trip',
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
registerShimConformance(selected, freecivV1Conformance);

test('the teardown check detects a worker that is not terminated', async () => {
  await expect(runShimConformanceCase(freecivV1Fixture(true), 'teardown.releases')).rejects.toMatchObject({
    name: 'ShimConformanceFailure',
    check: 'teardown.releases',
  });
});
