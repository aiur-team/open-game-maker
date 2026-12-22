import { strict as assert } from 'node:assert';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { fixture } from './standalone-fixture.mjs';

test('standalone policy accepts a safe commit and refuses an unsafe commit', () => {
  const cli = fileURLToPath(new URL('../../packages/gm-cli/dist/index.js', import.meta.url));
  for (const unsafe of [false, true]) {
    const f = fixture({ realGates: true, unsafe });
    const result = spawnSync(
      process.execPath,
      [
        cli,
        'publish',
        'lantern',
        '--check',
        '--checkout',
        f.checkout,
        '--sha',
        f.head,
        '--repo-visibility',
        'private',
        '--json',
      ],
      { encoding: 'utf8', env: f.env },
    );
    assert.equal(result.status, unsafe ? 1 : 0, result.stderr);
    const verdict = JSON.parse(result.stdout);
    assert.equal(verdict.allowed, !unsafe);
    if (unsafe) assert(verdict.reasons.some((reason) => reason.code === 'secret' && reason.path === 'unsafe.txt'));
  }
});

test(
  'runs the real offline root scripts with a staged granted blob and local Chromium ready gate',
  { timeout: 120_000 },
  () => {
    const f = fixture({ realGates: true, blob: 'granted' });
    const ci = JSON.parse(f.invoke('check'));
    assert.equal(ci.head, f.head);
    assert.equal(ci.base, f.base);
    assert.deepEqual(ci.steps, ['release', 'install', 'typecheck', 'lint', 'build', 'test', 'ready']);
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
  assert.throws(() => f.invoke('check'), /unsafe\.txt: token-like string at line 1/u);
  assert.equal(f.callsRead().filter((call) => call.candidateGate).length, 1);
  const verdict = JSON.parse(f.callsRead().find((call) => call.policyOutput).policyOutput);
  assert.equal(verdict.allowed, false);
  assert(verdict.reasons.some((reason) => reason.code === 'secret' && reason.path === 'unsafe.txt'));
  assert.equal(f.callsRead().filter((call) => call.realStep).length, 0);
  assert.equal(f.callsRead().filter((call) => call.publish).length, 0);
});

test('the real local publish policy refuses an ungranted blob before running game scripts', () => {
  const f = fixture({ realGates: true, blob: 'ungranted' });
  assert.throws(() => f.invoke('check'));
  const verdict = JSON.parse(f.callsRead().find((call) => call.policyOutput).policyOutput);
  assert.equal(verdict.allowed, false);
  assert(verdict.reasons.some((reason) => reason.detail.includes('no trusted per-game authorization')));
  assert.equal(f.callsRead().filter((call) => call.realStep).length, 0);
});

test('runs an overlay game from ogm inside the whole fork', { timeout: 120_000 }, () => {
  const f = fixture({ realGates: true, overlay: true });
  const ci = JSON.parse(f.invoke('check'));
  assert.deepEqual(ci.steps, ['release', 'install', 'typecheck', 'lint', 'build', 'test', 'ready']);
  assert.equal(ci.tree, f.git(f.checkout, 'rev-parse', `${ci.candidate}^{tree}`));
  const gates = f.callsRead().filter((call) => call.realStep);
  assert.deepEqual(gates[0].realStep, ['install', '--offline', '--frozen-lockfile', '--ignore-workspace']);
  const directories = f
    .callsRead()
    .filter((call) => call.ciScope?.some((arg) => arg.endsWith('/pnpm')))
    .map(({ ciScope }) => ciScope[ciScope.indexOf('-C') + 1]);
  assert.equal(directories.length, 5);
  assert(directories.every((directory) => directory.endsWith('/ogm')));
});

test('refuses an overlay candidate that changes a pinned upstream file', { timeout: 120_000 }, () => {
  const f = fixture({ realGates: true, overlay: true, changedUpstream: true });
  assert.throws(() => f.invoke('check'));
  const ran = f.callsRead().filter((call) => call.realStep);
  assert.deepEqual(
    ran.map(({ realStep }) => realStep[1]),
    ['--offline', 'typecheck'],
  );
  assert.equal(f.callsRead().filter((call) => call.ready || call.publish).length, 0);
});
