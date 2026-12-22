import { strict as assert } from 'node:assert';
import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { fixture } from './standalone-fixture.mjs';

test('checks the root candidate and publishes the actual verified merge with matching QA evidence', () => {
  const f = fixture();
  const ci = JSON.parse(f.invoke('check'));
  assert.deepEqual(ci.steps, ['release', 'install', 'typecheck', 'lint', 'build', 'test', 'ready']);
  assert.equal(ci.head, f.head);
  assert.equal(ci.base, f.base);
  assert.equal(f.git(f.checkout, 'for-each-ref', '--format=%(refname)', 'refs/ogm-standalone/'), '');
  const sha = f.merge();
  const args = ['--head', f.head, '--base', f.base];
  const release = JSON.parse(f.invoke('release', args));
  const qa = JSON.parse(f.invoke('qa', args));
  assert.equal(release.sha, sha);
  assert.equal(release.gameId, 'g_lantern');
  assert.equal(release.buildId, 'build_1');
  assert.equal(release.releaseId, 'rel_1');
  assert.equal(release.artifactSha256, 'e'.repeat(64));
  assert.equal(JSON.parse(readFileSync(f.factsPath, 'utf8')).publishedBuildSha, f.base);
  assert.equal(f.git(f.checkout, 'for-each-ref', '--format=%(refname)', 'refs/ogm-standalone/'), '');
  assert.equal(qa.qa.verdict, 'pass');
  assert.equal(qa.qa.health, 'pass');
  assert.equal(JSON.parse(f.invoke('qa', args)).buildId, 'build_1');
  const calls = f.callsRead();
  assert.deepEqual(
    calls.filter((c) => c.step).map((c) => c.step[1] ?? c.step[0]),
    ['--offline', 'typecheck', 'lint', 'build', 'test'],
  );
  assert.equal(calls.filter((c) => c.publish).length, 1);
  const build = calls.find((c) => c.step?.[1] === 'build');
  assert.deepEqual(build.step, ['run', 'build', '--base=./', '--mode=published']);
  assert.equal(build.nodeEnv, 'production');
  assert.deepEqual(calls.find((c) => c.candidateGate).candidateGate, [
    'lantern',
    '--check',
    '--checkout',
    f.checkout,
    '--sha',
    ci.candidate,
    '--repo-visibility',
    'private',
    '--json',
  ]);
  assert.equal(calls.filter((c) => c.ready).length, 1);
  assert.equal(calls.filter((c) => c.ciScope).length, 6);
  assert.ok(calls.filter((c) => c.ciScope).every((call) => call.ciScope.includes('--property=RuntimeMaxSec=1800')));
  assert.deepEqual(calls.find((c) => c.publish).publish.slice(0, 5), [
    'lantern',
    '--sha',
    sha,
    '--checkout',
    f.checkout,
  ]);
  assert.throws(() => f.invoke('release', args));
});

test('does not accept a health sweep that skipped the exact release', () => {
  const f = fixture();
  f.invoke('check');
  f.merge();
  const args = ['--head', f.head, '--base', f.base];
  f.invoke('release', args);
  writeFileSync(join(f.dir, 'health-exit'), '75');
  writeFileSync(join(f.dir, 'health-skipped'), 'yes');
  assert.throws(() => f.invoke('qa', args));
});

test('checks the exact game and build when the global health sweep is pending', () => {
  const f = fixture();
  f.invoke('check');
  f.merge();
  const args = ['--head', f.head, '--base', f.base];
  f.invoke('release', args);
  writeFileSync(join(f.dir, 'health-exit'), '1');
  assert.throws(() => f.invoke('qa', args));
  assert.equal(f.callsRead().filter((call) => call.gameHealth).length, 0);
  writeFileSync(join(f.dir, 'health-exit'), '75');
  assert.equal(JSON.parse(f.invoke('qa', args)).qa.health, 'pass');
  assert.deepEqual(
    f
      .callsRead()
      .find((call) => call.gameHealth)
      .gameHealth.slice(2),
    ['--game', 'g_lantern', '--build', 'build_1'],
  );
});

test('accepts fresh health observations already recorded by the release sweep', () => {
  const f = fixture();
  f.invoke('check');
  f.merge();
  const args = ['--head', f.head, '--base', f.base];
  f.invoke('release', args);
  writeFileSync(join(f.dir, 'cached-health'), 'yes');
  assert.equal(JSON.parse(f.invoke('qa', args)).qa.health, 'pass');
});

test('refuses health observations recorded before the candidate was checked', () => {
  const f = fixture();
  f.invoke('check');
  f.merge();
  const args = ['--head', f.head, '--base', f.base];
  f.invoke('release', args);
  writeFileSync(join(f.dir, 'stale-health'), 'yes');
  assert.throws(() => f.invoke('qa', args));
});

test('refuses observations recorded before the release began', () => {
  const f = fixture();
  const ci = JSON.parse(f.invoke('check'));
  f.merge();
  const args = ['--head', f.head, '--base', f.base];
  f.invoke('release', args);
  writeFileSync(join(f.dir, 'health-time'), String(Date.parse(ci.checkedAt)));
  assert.throws(() => f.invoke('qa', args));
});

test('accepts player passes when optional health roles lack access', () => {
  const f = fixture();
  f.invoke('check');
  f.merge();
  const args = ['--head', f.head, '--base', f.base];
  f.invoke('release', args);
  writeFileSync(join(f.dir, 'health-no-access'), 'yes');
  assert.equal(JSON.parse(f.invoke('qa', args)).qa.health, 'pass');
});

test('runs the same root gates using a standalone npm recipe', () => {
  const f = fixture({ manager: 'npm' });
  const ci = JSON.parse(f.invoke('check'));
  assert.deepEqual(ci.steps, ['release', 'install', 'typecheck', 'lint', 'build', 'test', 'ready']);
  assert.deepEqual(
    f
      .callsRead()
      .filter((call) => call.npm)
      .map((call) => call.npm[1] ?? call.npm[0]),
    ['--offline', 'typecheck', 'lint', 'build', 'test'],
  );
});

test('clears earlier output before the production build', () => {
  const f = fixture();
  writeFileSync(join(f.dir, 'prebuild-dist'), 'yes');
  f.invoke('check');
  assert.equal(f.callsRead().find((call) => call.productionBuild)?.priorDist, false);
});

test('denies the registry to game scripts and runs ready from a staged runtime', () => {
  const f = fixture();
  writeFileSync(join(f.dir, 'require-data-mask'), 'yes');
  f.invoke('check');
  const ready = f.callsRead().find((call) => call.ready).ready;
  assert.ok(ready.some((arg) => arg.endsWith('/trusted-ready.mjs')));
  assert.ok(!ready.some((arg) => arg.endsWith('/packages/gm-cli/dist/index.js')));
});

test('rejects health deployment changes during the play check', () => {
  const f = fixture();
  f.invoke('check');
  f.merge();
  const args = ['--head', f.head, '--base', f.base];
  f.invoke('release', args);
  writeFileSync(join(f.dir, 'drift-health'), 'yes');
  assert.throws(() => f.invoke('qa', args));
});

test('rejects a passing play report for a different build', () => {
  const f = fixture();
  f.invoke('check');
  f.merge();
  const args = ['--head', f.head, '--base', f.base];
  f.invoke('release', args);
  writeFileSync(join(f.dir, 'wrong-build'), 'yes');
  assert.throws(() => f.invoke('qa', args));
  const repo = createHash('sha256').update('example/lantern').digest('hex');
  assert.equal(existsSync(join(f.env.HOME, '.local/state/ogm/standalone', repo, f.head, f.base, 'qa.json')), false);
});

test('uses the publisher test-mode build for gm test scripts', () => {
  for (const manager of ['pnpm', 'npm']) {
    const f = fixture({ manager, testScript: 'gm test' });
    f.invoke('check');
    const calls = f.callsRead();
    if (manager === 'pnpm') {
      assert.ok(
        calls.some(
          (call) =>
            JSON.stringify(call.step) === JSON.stringify(['exec', 'vite', 'build', '--mode', 'test', '--base=./']),
        ),
      );
    } else {
      assert.ok(calls.some((call) => JSON.stringify(call.npm) === JSON.stringify(['run', 'ogm:test-build'])));
    }
  }
});

test('fails before merge when the publish policy refuses the candidate', () => {
  const f = fixture();
  writeFileSync(join(f.dir, 'policy-fail'), 'yes');
  assert.throws(() => f.invoke('check'));
  assert.equal(f.callsRead().filter((call) => call.publish).length, 0);
});

test('a failed rerun invalidates the old receipt and successful reruns can replace it', () => {
  const f = fixture();
  f.invoke('check');
  const repo = createHash('sha256').update('example/lantern').digest('hex');
  const state = join(f.env.HOME, '.local/state/ogm/standalone', repo, f.head, f.base);
  assert.ok(readdirSync(state).every((name) => !name.startsWith('sandbox-work-')));
  f.invoke('check');
  writeFileSync(join(f.dir, 'fail'), 'lint');
  assert.throws(() => f.invoke('check'));
  assert.ok(readdirSync(state).every((name) => !name.startsWith('sandbox-work-')));
  f.merge();
  assert.throws(() => f.invoke('release', ['--head', f.head, '--base', f.base]));
  assert.equal(f.callsRead().filter((call) => call.publish).length, 0);
});

test('refuses a fabricated receipt with the wrong base after release', () => {
  const f = fixture();
  f.invoke('check');
  f.merge();
  const args = ['--head', f.head, '--base', f.base];
  f.invoke('release', args);
  const repo = createHash('sha256').update('example/lantern').digest('hex');
  const dir = join(f.env.HOME, '.local/state/ogm/standalone', repo, f.head);
  const receipt = JSON.parse(readFileSync(join(dir, f.base, 'ci.json'), 'utf8'));
  const otherBase = 'a'.repeat(40);
  mkdirSync(join(dir, otherBase));
  writeFileSync(join(dir, otherBase, 'ci.json'), JSON.stringify({ ...receipt, base: otherBase }));
  assert.throws(() => f.invoke('release', ['--head', f.head, '--base', otherBase]));
  assert.equal(f.callsRead().filter((c) => c.publish).length, 1);
});

test('reconciles a pending release without submitting a second build', () => {
  const f = fixture();
  f.invoke('check');
  const sha = f.merge();
  const args = ['--head', f.head, '--base', f.base];
  writeFileSync(join(f.dir, 'pending'), 'yes');
  assert.throws(() => f.invoke('release', args));
  const facts = JSON.parse(readFileSync(f.factsPath, 'utf8'));
  Object.assign(facts, { servingBuildSha: sha, publishedReleaseId: 'rel_1', servingBuildId: 'build_1' });
  writeFileSync(f.factsPath, JSON.stringify(facts));
  const release = JSON.parse(f.invoke('release', args));
  assert.equal(release.artifactSha256, 'e'.repeat(64));
  assert.equal(release.buildId, 'build_1');
  assert.equal(release.releaseId, 'rel_1');
  assert.equal(f.callsRead().filter((c) => c.publish).length, 1);
});

test('retries a preflight failure that never invoked the publisher', () => {
  const f = fixture();
  f.invoke('check');
  f.merge();
  const args = ['--head', f.head, '--base', f.base];
  const lock = join(f.dir, 'executor', '.og-publish-game-lantern.lock');
  mkdirSync(lock);
  assert.throws(() => f.invoke('release', args));
  assert.equal(f.callsRead().filter((call) => call.publish).length, 0);
  rmdirSync(lock);
  const release = JSON.parse(f.invoke('release', args));
  assert.equal(release.buildId, 'build_1');
  assert.equal(f.callsRead().filter((call) => call.publish).length, 1);
});

test('reconciles a successful publish after a transient facts failure', () => {
  const f = fixture();
  f.invoke('check');
  f.merge();
  const args = ['--head', f.head, '--base', f.base];
  writeFileSync(join(f.dir, 'transient-facts'), 'yes');
  assert.throws(() => f.invoke('release', args));
  const release = JSON.parse(f.invoke('release', args));
  assert.equal(release.buildId, 'build_1');
  assert.equal(f.callsRead().filter((c) => c.publish).length, 1);
});

test('preserves a scoped publisher receipt and attention when diagnostics contain JSON', () => {
  const f = fixture();
  f.invoke('check');
  f.merge();
  delete f.env.OG_PUBLISH_HEAVY_SCOPE;
  writeFileSync(join(f.dir, 'noisy'), 'yes');
  const release = JSON.parse(f.invoke('release', ['--head', f.head, '--base', f.base]));
  assert.equal(release.prototypeReview.state, 'failed');
  assert.equal(f.callsRead().filter((c) => c.publish).length, 1);
});

test('rejects a changed head or a candidate gate failure before publishing', () => {
  for (const problem of [
    'drift',
    'build-fail',
    'mutate',
    'ignored',
    'ready-fail',
    'dist-link',
    'dist-mutate',
    'visibility-drift',
  ]) {
    const f = fixture();
    const previousRelease = readFileSync(f.factsPath, 'utf8');
    if (problem === 'build-fail') writeFileSync(join(f.dir, 'fail'), 'build');
    else writeFileSync(join(f.dir, problem), 'yes');
    assert.throws(() => f.invoke('check'));
    assert.equal(f.callsRead().filter((c) => c.publish).length, 0);
    assert.equal(readFileSync(f.factsPath, 'utf8'), previousRelease);
    assert.equal(f.git(f.checkout, 'for-each-ref', '--format=%(refname)', 'refs/ogm-standalone/'), '');
  }
});

test('refuses a merged tree that differs from the tested candidate', () => {
  const f = fixture();
  f.invoke('check');
  f.merge(true);
  assert.throws(() => f.invoke('release', ['--head', f.head, '--base', f.base]));
  assert.equal(f.callsRead().filter((c) => c.publish).length, 0);
});

test('refuses a merge after main advances even when the merged tree is unchanged', () => {
  const f = fixture();
  f.invoke('check');
  f.git(f.source, 'commit', '--allow-empty', '-qm', 'advance main');
  f.merge();
  assert.throws(() => f.invoke('release', ['--head', f.head, '--base', f.base]));
  assert.equal(f.callsRead().filter((c) => c.publish).length, 0);
});

test('rejects a checkout whose effective origin is another repository', () => {
  const f = fixture();
  f.git(f.checkout, 'remote', 'set-url', 'origin', 'https://github.com/other/lantern.git');
  assert.throws(() => f.invoke('check'));
  assert.equal(f.callsRead().length, 0);
});

test('refuses a publisher selected from game-controlled source', () => {
  const f = fixture();
  const publisher = join(f.checkout, 'publisher');
  cpSync(join(f.dir, 'bin/publisher'), publisher);
  assert.throws(() => f.invoke('check', ['--publisher', publisher]));
});

test('does not resolve privileged tools from the registered checkout', () => {
  const f = fixture();
  const bin = join(f.checkout, 'untrusted-bin');
  const marker = join(f.dir, 'untrusted-tool-ran');
  mkdirSync(bin);
  for (const name of ['git', 'gh', 'pnpm', 'codex']) {
    writeFileSync(join(bin, name), `#!/bin/sh\ntouch '${marker}'\nexit 1\n`, { mode: 0o755 });
  }
  f.env.PATH = `${bin}:${f.env.PATH}`;
  f.invoke('check');
  assert.equal(existsSync(marker), false);
});
