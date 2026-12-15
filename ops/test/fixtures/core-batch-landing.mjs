import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';

export function applyHostedCheckRace(state, remote, git) {
  const { racingHead, lateHostSteps } = state;
  if (racingHead) {
    git(remote, 'update-ref', 'refs/heads/main', racingHead);
    delete state.racingHead;
  }
  if (lateHostSteps) {
    state.pulls.find(({ number }) => number === lateHostSteps).body +=
      '\n## Host steps\n\n- [ ] Restart the service.\n';
    delete state.lateHostSteps;
  }
  return Boolean(racingHead || lateHostSteps);
}

function testProtectedMerge(temp, { setup, passes, git }) {
  const healthy = setup(temp, 'healthy', [
    [101, 'lower', { labels: ['priority:2'] }],
    [102, 'held', { labels: ['hold-for-look'] }],
    [103, 'higher', { labels: ['priority:1'], check: 'success' }],
    [104, 'pc', { labels: ['pc:ci'] }],
    [105, 'draft', { pull: { draft: true } }],
    [106, 'hosted-red', { check: 'failure' }],
  ]);
  writeFileSync(healthy.queue, '101\n103\n');
  healthy.update((current) => {
    current.pulls[0].body += '\n## UI review\n\nImpeccable: Controls checked.\nDesign: docs/design/controls.md\n';
    current.pulls[2].body += '\n## UI review\n\nImpeccable: Layout checked.\nDesign: docs/design/layout.md\n';
  });
  const [lower, , higher] = healthy.read().pulls.map((entry) => entry.head.sha);
  passes(healthy.run('--dry-run'));
  assert.equal(healthy.read().writes.length, 0, 'dry-run may not mutate GitHub');
  assert.equal(git(healthy.remote, 'for-each-ref', 'refs/heads/executor/core-batch/'), '', 'dry-run may not push');
  healthy.update((data) => (data.runs = []));

  passes(healthy.run());
  const data = healthy.read();
  assert.deepEqual(
    data.runs.map(({ runner, files, parents, base }) => [runner, files, parents, base]),
    [['pc', ['higher', 'lower'], [lower, higher], healthy.base]],
  );
  assert.deepEqual(
    data.writes.map(({ method, path }) => [method, path]),
    [['POST', 'pulls']],
  );
  const batch = data.pulls.find((entry) => entry.number === 900);
  assert.equal(batch.draft, false);
  assert.match(batch.body, /Impeccable: See the member critiques in #101, #103\./);
  assert.match(batch.body, /Design: `docs\/design\/controls\.md`, `docs\/design\/layout\.md`/);
  assert.equal(git(healthy.remote, 'rev-parse', 'refs/heads/main'), healthy.base);

  passes(healthy.run());
  assert.equal(healthy.read().writes.length, 1, 'pending hosted check must wait');
  assert.equal(healthy.read().runs.length, 1, 'waiting on a batch does not run CI again');
  healthy.update((current) => {
    current.checks[batch.head.sha] = 'success';
    current.strictRequired = false;
  });
  const loose = healthy.run();
  assert.equal(loose.status, 2, loose.output);
  assert.match(loose.output, /must require branches to be up to date/);
  assert.equal(healthy.read().writes.length, 1, 'protect the checked base with strict required status checks');
  assert.equal(git(healthy.remote, 'rev-parse', 'main'), healthy.base);
  assert.ok(healthy.hasPending(), 'the same checked batch can retry once strict required checks are enabled');

  healthy.update((current) => {
    current.strictRequired = true;
    current.hiddenMerges = [101];
  });
  passes(healthy.run());
  assert.deepEqual(healthy.read().writes.at(-1), {
    method: 'PUT',
    path: 'pulls/900/merge',
    data: { sha: batch.head.sha, merge_method: 'merge' },
  });
  assert.equal(git(healthy.remote, 'show', '--format=%P', '--no-patch', 'main'), `${healthy.base} ${batch.head.sha}`);
  assert.equal(git(healthy.remote, 'diff', 'main', batch.head.sha), '', 'the landed tree matches the tested tree');
  for (const head of [lower, higher]) git(healthy.remote, 'merge-base', '--is-ancestor', head, 'main');
  assert.ok(healthy.hasPending(), 'keep the receipt while GitHub has not marked every member merged');
  assert.ok(healthy.read().mergeObservations.some(({ number, merged }) => number === 101 && !merged));

  healthy.update((current) => delete current.hiddenMerges);
  passes(healthy.run());
  assert.deepEqual(
    [
      ...new Set(
        healthy
          .read()
          .mergeObservations.filter(({ merged }) => merged)
          .map(({ number }) => number),
      ),
    ].sort(),
    [101, 103],
    'both original PRs must report merged before the receipt is retired',
  );
  assert.equal(healthy.read().writes.length, 2, 'GitHub propagation does not send another merge');
  assert.equal(healthy.hasPending(), false);
}

function testStaleBase(temp, { setup, passes, git, checkout, commit }) {
  const movedBase = setup(temp, 'base-drift', [[123, 'one']]);
  passes(movedBase.run());
  const original = movedBase.read().pulls.at(-1);
  assert.equal(original.title, 'Core batch: 1 PR', 'a singleton starts validation on the first invocation');
  checkout(movedBase.tree, movedBase.base);
  const newBase = commit(movedBase.tree, 'concurrent merge');
  git(movedBase.tree, 'push', '--quiet', movedBase.remote, 'HEAD:refs/heads/main');
  movedBase.update((current) => (current.checks[original.head.sha] = 'success'));
  passes(movedBase.run());
  const rebuilt = movedBase.read();
  assert.equal(rebuilt.pulls.find((entry) => entry.number === original.number).state, 'closed');
  assert.equal(rebuilt.pulls.at(-1).number, 901);
  assert.equal(rebuilt.runs.at(-1).base, newBase, 'the replacement batch runs CI on the new main');
  assert.notEqual(rebuilt.pulls.at(-1).head.sha, original.head.sha);
  assert.equal(
    rebuilt.writes.some(({ method }) => method === 'PUT'),
    false,
    'never merge with the old required check',
  );
  assert.equal(git(movedBase.remote, 'rev-parse', 'main'), newBase, 'stale batch base cannot land');

  const racing = setup(temp, 'base-advances-during-check', [[136, 'one']]);
  passes(racing.run());
  checkout(racing.tree, racing.base);
  const racer = commit(racing.tree, 'other merge');
  git(racing.tree, 'push', '--quiet', racing.remote, 'HEAD:refs/heads/concurrent-merge');
  racing.update((current) => {
    current.checks[current.pulls.at(-1).head.sha] = 'success';
    current.racingHead = racer;
  });
  passes(racing.run());
  assert.equal(git(racing.remote, 'rev-parse', 'main'), racer, 'recheck main after observing hosted required');
  assert.equal(
    racing.read().writes.some(({ method }) => method === 'PUT'),
    false,
  );
  assert.equal(racing.read().runs.at(-1).base, racer, 'a last-minute base change rebuilds immediately');
}

function testServerRejectsStaleBase(temp, { setup, passes, git, checkout, commit }) {
  const fixture = setup(temp, 'base-advances-at-merge', [[138, 'one']]);
  passes(fixture.run());
  const original = fixture.read().pulls.at(-1);
  checkout(fixture.tree, fixture.base);
  const newBase = commit(fixture.tree, 'concurrent merge');
  git(fixture.tree, 'push', '--quiet', fixture.remote, 'HEAD:refs/heads/concurrent-merge');
  fixture.update((current) => {
    current.checks[original.head.sha] = 'success';
    current.racingHeadAtMerge = newBase;
  });
  const rejected = fixture.run();
  assert.equal(rejected.status, 2, rejected.output);
  assert.match(rejected.output, /Head branch is out of date/);
  assert.equal(git(fixture.remote, 'rev-parse', 'main'), newBase);
  assert.equal(fixture.read().writes.at(-1).path, 'pulls/900/merge');
  assert.ok(fixture.hasPending(), 'keep the receipt across a rejected merge request');

  passes(fixture.run());
  const rebuilt = fixture.read();
  assert.equal(rebuilt.pulls.find((entry) => entry.number === original.number).state, 'closed');
  assert.equal(rebuilt.pulls.at(-1).number, 901);
  assert.equal(rebuilt.runs.at(-1).base, newBase);
}

function testBatchCap(temp, { setup, passes }) {
  const entries = Array.from({ length: 5 }, (_, index) => [150 + index, `candidate-${index}`]);
  for (const [maxSize, expected] of [
    [undefined, 4],
    ['2', 2],
  ]) {
    const cap = setup(temp, `cap-${expected}`, entries, maxSize);
    writeFileSync(cap.queue, '154\n153\n152\n151\n150\n');
    passes(cap.run());
    const data = cap.read();
    const expectedHeads = data.pulls
      .slice(0, 5)
      .reverse()
      .slice(0, expected)
      .map(({ head }) => head.sha);
    assert.deepEqual(data.runs[0].parents, expectedHeads, 'validate up to the cap in ranked queue order');
    assert.equal(data.pulls.at(-1).title, `Core batch: ${expected} PRs`);
  }

  const resized = setup(temp, 'pending-cap', entries.slice(0, 3));
  passes(resized.run());
  const original = resized.read().pulls.at(-1);
  resized.update((current) => (current.checks[original.head.sha] = 'success'));
  resized.setMaxSize('2');
  passes(resized.run());
  const data = resized.read();
  assert.equal(data.pulls.find((entry) => entry.number === original.number).state, 'closed');
  assert.equal(data.pulls.at(-1).title, 'Core batch: 2 PRs');
  assert.equal(
    data.writes.some(({ method }) => method === 'PUT'),
    false,
    'a checked receipt above a reduced cap cannot land',
  );

  const invalid = setup(temp, 'invalid-cap', entries.slice(0, 1), '0');
  const result = invalid.run();
  assert.equal(result.status, 2, result.output);
  assert.match(result.output, /CORE_BATCH_MAX_SIZE/);
  assert.equal(invalid.read().runs.length, 0);
  assert.equal(invalid.read().writes.length, 0);
}

function testHostSteps(temp, { setup, passes, git }) {
  const fixture = setup(temp, 'host-steps', [
    [159, 'required-change'],
    [160, 'deploy-smoke'],
    [161, 'malformed-steps'],
    [162, 'no-steps'],
    [163, 'empty-steps'],
  ]);
  fixture.update(({ pulls }) => {
    pulls[0].body += '\n## Host steps\n\n- [x] Install the helper.\n- [ ] Provision the application secret.\n';
    pulls[1].body += [
      '',
      '## Local tests',
      '- Post-deploy check: Open the app on a physical phone.',
      '',
      '```md',
      '<!-- comment syntax in an example',
      '## Host steps',
      '- [ ] Fake example task.',
      '```',
      '<!--',
      '## Host steps',
      '- [ ] Fake template task.',
      '-->',
    ].join('\n');
    pulls[2].body += '\n## Host steps\n\nNone\n\n## Host steps\n\n- [x] Install the helper.\n- Supply the secret.\n';
    pulls[3].body += '\n## Host steps\n\nNone\n';
    pulls[4].body += '\n## Host steps\n\n## Local tests\n';
  });
  const dryRun = fixture.run('--dry-run');
  passes(dryRun);
  assert.match(dryRun.output, /#159: waiting for required host steps/);
  assert.match(dryRun.output, /Core batch on \w+: \[160 162\]/);
  assert.equal(fixture.read().writes.length, 0);

  fixture.update(({ pulls }) => (pulls[0].body = pulls[0].body.replace('- [ ]', '- [x]')));
  passes(fixture.run());
  const batch = fixture.read().pulls.at(-1);
  assert.equal(batch.title, 'Core batch: 3 PRs');
  fixture.update(({ pulls, checks }) => {
    checks[batch.head.sha] = 'success';
    pulls[0].body += '- [ ] Restart the service.\n';
  });
  const rechecked = fixture.run();
  passes(rechecked);
  assert.match(rechecked.output, /#159: waiting for required host steps/);
  assert.equal(git(fixture.remote, 'rev-parse', 'main'), fixture.base);
  assert.equal(fixture.read().pulls.at(-1).state, 'closed', 'retire the batch when a member adds a required step');
  assert.ok(fixture.read().writes.every(({ method }) => method !== 'PUT'));
}

function testLateHostSteps(temp, { setup, passes, git }) {
  const fixture = setup(temp, 'late-host-steps', [[164, 'late-change']]);
  passes(fixture.run());
  fixture.update((state) => {
    state.checks[state.pulls.at(-1).head.sha] = 'success';
    state.lateHostSteps = 164;
  });
  const rechecked = fixture.run();
  passes(rechecked);
  assert.match(rechecked.output, /#164: waiting for required host steps/);
  assert.equal(git(fixture.remote, 'rev-parse', 'main'), fixture.base);
  assert.equal(fixture.read().pulls.at(-1).state, 'closed');
  assert.ok(fixture.read().writes.every(({ method }) => method !== 'PUT'));
}

export function testLandingScenarios(temp, fixtures) {
  testLateHostSteps(temp, fixtures);
  testProtectedMerge(temp, fixtures);
  testStaleBase(temp, fixtures);
  testServerRejectsStaleBase(temp, fixtures);
  testBatchCap(temp, fixtures);
  testHostSteps(temp, fixtures);
}
