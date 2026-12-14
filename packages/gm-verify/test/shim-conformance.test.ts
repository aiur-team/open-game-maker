import { expect, test } from 'vitest';

import { unitFixture } from '../fixtures/shims/unit.js';
import type { Fault } from '../fixtures/shims/game.js';
import { registerShimConformance, runShimConformanceCase, type ShimConformanceCase } from '../src/shims/conformance.js';

registerShimConformance(test, unitFixture('mgba'));
registerShimConformance(test, unitFixture('independent'));

const faults: [Fault, ShimConformanceCase, string][] = [
  ['early-completion', 'boot.after-render', 'boot.after-render'],
  ['double-input', 'input.once', 'input.once'],
  ['native-pause', 'pause.owned', 'pause.owned'],
  ['running-clock', 'pause.frozen', 'clock.frozen'],
  ['running-audio', 'pause.frozen', 'audio.frozen'],
  ['catch-up', 'pause.frozen', 'clock.no-catch-up'],
  ['wrong-volume', 'audio.settings', 'audio.volume'],
  ['wrong-mute', 'audio.settings', 'audio.mute'],
  ['bad-save', 'save.round-trip', 'save.round-trip'],
  ['late-restore', 'boot.after-render', 'boot.restore-first'],
  ['late-engine-read', 'boot.after-render', 'boot.restore-first'],
  ['bad-pin', 'stage.reject-before-output', 'stage.reject-before-output'],
  ['leak', 'teardown.releases', 'teardown.releases'],
];

test.each(faults)('%s fails its named conformance assertion', async (fault, scenario, check) => {
  await expect(runShimConformanceCase(unitFixture('independent', fault), scenario)).rejects.toMatchObject({
    name: 'ShimConformanceFailure',
    check,
  });
});
