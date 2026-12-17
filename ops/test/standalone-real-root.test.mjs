import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { fixture } from './standalone-fixture.mjs';

test(
  'runs the real offline root scripts and local Chromium ready gate for the tested candidate',
  { timeout: 120_000 },
  () => {
    const f = fixture({ realGates: true });
    const ci = JSON.parse(f.invoke('check'));
    assert.equal(ci.head, f.head);
    assert.equal(ci.base, f.base);
    assert.deepEqual(ci.steps, ['install', 'typecheck', 'lint', 'build', 'test', 'ready', 'release']);
    assert.equal(f.callsRead().filter((call) => call.candidateGate).length, 1);
    assert.deepEqual(
      f
        .callsRead()
        .filter((call) => call.realStep)
        .map((call) => call.realStep[1] ?? call.realStep[0]),
      ['--offline', 'typecheck', 'lint', 'build', 'test'],
    );
  },
);

test('the real local publish policy refuses an unsafe candidate', { timeout: 120_000 }, () => {
  const f = fixture({ realGates: true, unsafe: true });
  assert.throws(() => f.invoke('check'));
  assert.equal(f.callsRead().filter((call) => call.candidateGate).length, 1);
  const verdict = JSON.parse(f.callsRead().find((call) => call.policyOutput).policyOutput);
  assert.equal(verdict.allowed, false);
  assert(verdict.reasons.some((reason) => reason.code === 'secret' && reason.path === 'unsafe.txt'));
  assert.equal(f.callsRead().filter((call) => call.publish).length, 0);
});
