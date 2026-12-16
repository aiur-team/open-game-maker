import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { applyHostedCheckRace, testLandingScenarios } from './core-batch-landing.mjs';

const fixture = fileURLToPath(import.meta.url);
const root = resolve(dirname(fixture), '../../..');
const repository = 'fixture/core';
const actor = { login: 'fixture-executor' };
const configuration = ['-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid'];

function git(tree, ...args) {
  return execFileSync('git', ['-C', tree, ...configuration, ...args], { encoding: 'utf8' }).trim();
}

function readJson(path) {
  return JSON.parse(readFileSync(path, 'utf8'));
}

function writeJson(path, value) {
  writeFileSync(path, JSON.stringify(value));
}

function checkout(tree, revision) {
  git(tree, 'checkout', '--quiet', '--detach', revision);
}

function commit(tree, file) {
  mkdirSync(dirname(join(tree, file)), { recursive: true });
  writeFileSync(join(tree, file), `${file}\n`);
  git(tree, 'add', file);
  git(tree, 'commit', '--quiet', '--message', file);
  return git(tree, 'rev-parse', 'HEAD');
}

function labels(...values) {
  return values.map((name) => ({ name }));
}

function pull(number, branch, sha, body, options = {}) {
  return {
    number,
    state: 'open',
    draft: false,
    mergeable: true,
    title: `Pull ${number}`,
    created_at: '2026-12-12T00:00:00Z',
    updated_at: '2026-12-12T00:00:00Z',
    user: actor,
    html_url: `https://example.invalid/${repository}/pull/${number}`,
    labels: [],
    body,
    head: { ref: branch, sha, repo: { full_name: repository } },
    base: { ref: 'main', repo: { full_name: repository } },
    ...options,
  };
}

function required(sha, state) {
  return {
    id: 1,
    name: 'required',
    head_sha: sha,
    status: state === 'queued' ? 'queued' : 'completed',
    conclusion: state === 'queued' ? null : state,
    app: { slug: 'github-actions' },
  };
}

function pullAfterLanding(entry, remote, hiddenMerges) {
  if (entry.merged || hiddenMerges?.includes(entry.number)) return entry;
  const merged =
    spawnSync('git', ['-C', remote, 'merge-base', '--is-ancestor', entry.head.sha, 'refs/heads/main']).status === 0;
  return merged ? { ...entry, state: 'closed', merged: true } : entry;
}

function mergeBatch(entry, data, state, remote) {
  assert.equal(entry.state, 'open');
  assert.deepEqual(data, { sha: entry.head.sha, merge_method: 'merge' });
  assert.equal(state.checks[data.sha], 'success', 'the batch must have its own successful required check');
  assert.equal(git(remote, 'rev-parse', `refs/heads/${entry.head.ref}`), data.sha, 'the merge head must still match');
  if (state.racingHeadAtMerge) {
    git(remote, 'update-ref', 'refs/heads/main', state.racingHeadAtMerge);
    delete state.racingHeadAtMerge;
  }
  const main = git(remote, 'rev-parse', 'refs/heads/main');
  const upToDate = spawnSync('git', ['-C', remote, 'merge-base', '--is-ancestor', main, data.sha]).status === 0;
  if (state.strictRequired !== false && !upToDate) {
    writeJson(process.env.CORE_BATCH_FIXTURE, state);
    console.error('gh: Head branch is out of date (HTTP 405)');
    process.exit(1);
  }
  const tree = git(remote, 'rev-parse', `${data.sha}^{tree}`);
  const sha = git(remote, 'commit-tree', tree, '-p', main, '-p', data.sha, '-m', `Merge pull request #${entry.number}`);
  git(remote, 'update-ref', 'refs/heads/main', sha, main);
  Object.assign(entry, { merged: true, state: 'closed', merge_commit_sha: sha });
  state.mergeObservations = [];
  writeJson(process.env.CORE_BATCH_FIXTURE, state);
  return { sha, merged: true };
}

function mockGithub(args) {
  assert.ok(!args.includes('--slurp'), 'unknown flag: --slurp');
  const state = readJson(process.env.CORE_BATCH_FIXTURE);
  const remote = process.env.CORE_BATCH_REMOTE;
  if (state.trackHeads) {
    for (const entry of state.pulls.filter((pull) => pull.number < 900)) {
      entry.head.sha = git(remote, 'rev-parse', `refs/heads/${entry.head.ref}`);
      entry.base.sha = git(remote, 'rev-parse', `refs/heads/${entry.base.ref}`);
      git(remote, 'update-ref', `refs/pull/${entry.number}/head`, entry.head.sha);
    }
    writeJson(process.env.CORE_BATCH_FIXTURE, state);
  }
  if (args[0] === 'api' && args[1] === 'user') return actor;
  assert.equal(args[0], 'api');
  if (args[1] === 'graphql') {
    const query = args.find((value) => value.startsWith('query='));
    assert.ok(query?.includes('BASE_REF_CHANGED_EVENT'));
    const numbers = [...query.matchAll(/p(\d+):pullRequest\(number:\d+\)/g)].map((match) => match[1]);
    return {
      data: {
        repository: Object.fromEntries(
          numbers.map((number) => [
            `p${number}`,
            { timelineItems: { nodes: state.restackOrigins?.[number] ? [state.restackOrigins[number]] : [] } },
          ]),
        ),
      },
    };
  }
  const endpoint = args.find((value) => value.startsWith(`repos/${repository}/`));
  assert.ok(endpoint, `Unexpected gh command ${args.join(' ')}`);
  const methodIndex = args.findIndex((value) => value === '--method' || value === '-X');
  const method = methodIndex === -1 ? 'GET' : args[methodIndex + 1];
  const paginated = (...pages) => {
    assert.ok(args.includes('--paginate'));
    assert.equal(args[args.indexOf('--jq') + 1], 'tojson');
    return pages.map((page) => JSON.stringify(page)).join('\n');
  };
  const path = endpoint.slice(`repos/${repository}/`.length).split('?')[0];
  const [kind, id, operation] = path.split('/');

  if (method === 'GET') {
    if (kind === 'pulls' && !id) {
      if (endpoint.includes('state=closed')) {
        const head = new URLSearchParams(endpoint.split('?')[1]).get('head')?.split(':').at(-1);
        return (state.closedPulls ?? []).filter((entry) => entry.head.ref === head);
      }
      const open = state.pulls
        .map((entry) => pullAfterLanding(entry, remote, state.hiddenMerges))
        .filter((entry) => entry.state === 'open');
      return open.length > 1 ? paginated(open.slice(0, 1), open.slice(1)) : paginated(open);
    }
    if (kind === 'pulls' && operation === 'reviews') return paginated([]);
    if (kind === 'pulls') {
      const response = pullAfterLanding(
        state.pulls.find((entry) => entry.number === Number(id)),
        remote,
        state.hiddenMerges,
      );
      if (state.mergeObservations && response.number < 900) {
        state.mergeObservations.push({ number: response.number, merged: Boolean(response.merged) });
        writeJson(process.env.CORE_BATCH_FIXTURE, state);
      }
      return response;
    }
    if (kind === 'issues') {
      return state.issues[id] ?? { number: Number(id), title: `Issue ${id}`, labels: [], state: 'open' };
    }
    if (path === 'rules/branches/main') {
      return paginated([
        {
          type: 'required_status_checks',
          parameters: {
            strict_required_status_checks_policy: state.strictRequired ?? true,
            required_status_checks: [{ context: 'required' }],
          },
        },
      ]);
    }
    if (kind === 'git' && id === 'commits') {
      const [sha, tree, ...parents] = git(remote, 'show', '--no-patch', '--format=%H %T %P', operation).split(' ');
      return { sha, tree: { sha: tree }, parents: parents.map((sha) => ({ sha })) };
    }
    if (kind === 'commits' && operation === 'check-runs') {
      const conclusion = state.checks[id];
      if (!conclusion) return paginated({ total_count: 0, check_runs: [] });
      const batchCheck = state.pulls.some((entry) => entry.number >= 900 && entry.head.sha === id);
      if (batchCheck && applyHostedCheckRace(state, remote, git)) writeJson(process.env.CORE_BATCH_FIXTURE, state);
      return paginated(
        { total_count: 2, check_runs: [required(id, 'success')] },
        { total_count: 2, check_runs: [{ ...required(id, conclusion), id: 2 }] },
      );
    }
    if (kind === 'commits' && operation === 'statuses') return paginated([]);
    if (kind === 'actions' && id === 'jobs') return { run_id: 500, run_attempt: 1 };
    if (path === 'actions/runs/500/attempts/1/jobs') {
      return paginated({ jobs: state.hostedJobs ?? [{ name: 'Open Games typecheck', conclusion: 'failure' }] });
    }
    if (kind === 'compare') {
      const [base, head] = id.split('...');
      return { merge_base_commit: { sha: git(remote, 'merge-base', base, head) } };
    }
  }

  const data = JSON.parse(readFileSync(0, 'utf8'));
  state.writes.push({ method, path, data });
  if (method === 'POST' && path === 'pulls') {
    const branch = data.head.split(':').at(-1);
    const head = git(remote, 'rev-parse', `refs/heads/${branch}`);
    const entry = pull(900 + state.pulls.filter((item) => item.number >= 900).length, branch, head, data.body, {
      draft: data.draft ?? false,
      title: data.title,
    });
    state.pulls.push(entry);
    writeJson(process.env.CORE_BATCH_FIXTURE, state);
    return entry;
  }
  if (method === 'POST' && kind === 'issues' && operation === 'comments') {
    writeJson(process.env.CORE_BATCH_FIXTURE, state);
    return { id: 500, body: data.body };
  }

  const entry = state.pulls.find((item) => item.number === Number(id));
  assert.ok(entry?.number >= 900, `Unexpected mutation of source PR ${id}`);
  if (method === 'PUT' && kind === 'pulls' && operation === 'merge') return mergeBatch(entry, data, state, remote);
  if (method === 'PATCH' && kind === 'pulls' && data.state === 'closed') {
    entry.state = 'closed';
    writeJson(process.env.CORE_BATCH_FIXTURE, state);
    return entry;
  }
  throw new Error(`Unexpected mutation ${method} ${path}`);
}

function mockRunner(runner, tree, base) {
  const state = readJson(process.env.CORE_BATCH_FIXTURE);
  const files = git(tree, 'diff', '--name-only', base, 'HEAD').split('\n');
  const parents = git(tree, 'rev-list', '--first-parent', '--reverse', `${base}..HEAD`)
    .split('\n')
    .filter(Boolean)
    .map((sha) => git(tree, 'show', '--format=%P', '--no-patch', sha).split(' ').at(-1));
  state.runs.push({ runner, files, parents, base });
  if (state.finishRedCheck && files.includes('red')) state.checks[state.finishRedCheck] = 'failure';
  writeJson(process.env.CORE_BATCH_FIXTURE, state);
  if (state.runnerExits?.[runner]) return state.runnerExits[runner];
  if (files.includes('red')) {
    console.log('fixture regression: red');
    console.log('core batch CI gate failed: test');
    return 1;
  }
  if (state.incompatible?.every((file) => files.includes(file))) {
    console.log('fixture regression: interaction between two passing PRs');
    return 1;
  }
  return 0;
}

function setup(parent, name, entries, maxSize) {
  const temp = join(parent, name);
  const tree = join(temp, 'source');
  const remote = join(temp, 'remote.git');
  const state = join(temp, 'github.json');
  const queue = join(temp, 'queue');
  const bin = join(temp, 'bin');
  let restack = false;
  mkdirSync(tree, { recursive: true });
  mkdirSync(remote);
  mkdirSync(bin);
  git(tree, 'init', '--quiet', '--initial-branch=main');
  git(remote, 'init', '--quiet', '--bare', '--initial-branch=main');
  const base = commit(tree, 'base');
  git(tree, 'push', '--quiet', remote, 'HEAD:refs/heads/main');
  const initial = { pulls: [], issues: {}, checks: {}, runs: [], writes: [] };
  for (const [number, file, options = {}] of entries) {
    const ticket = options.ticket ?? number;
    const previous = initial.pulls.find((entry) => entry.number === options.parent);
    checkout(tree, previous?.head.sha ?? base);
    const sha = commit(tree, file);
    git(tree, 'push', '--quiet', remote, `HEAD:refs/pull/${number}/head`);
    initial.pulls.push(pull(number, `aiur/${ticket}`, sha, `Closes #${ticket}\n`, options.pull));
    initial.issues[ticket] = {
      number: ticket,
      labels: labels('agent:ci-wait', ...(options.labels ?? [])),
      state: 'open',
    };
    initial.checks[sha] = options.check ?? 'queued';
  }
  writeJson(state, initial);
  writeFileSync(queue, '');
  for (const command of ['aiur-main', 'gh', 'pc', 'nuc']) {
    writeFileSync(join(bin, command), `#!/usr/bin/env bash\nexec node "$CORE_BATCH_FIXTURE_SCRIPT" ${command} "$@"\n`, {
      mode: 0o755,
    });
  }
  writeFileSync(
    join(bin, 'git'),
    `#!/usr/bin/env bash
push=false
for arg in "$@"; do
  case "$arg" in
    push) push=true ;;
    *:refs/heads/main) if "$push"; then echo 'protected main requires a pull request' >&2; exit 1; fi ;;
  esac
done
exec "$CORE_BATCH_FIXTURE_REAL_GIT" "$@"
`,
    { mode: 0o755 },
  );
  const realGit = execFileSync('sh', ['-c', 'command -v git'], { encoding: 'utf8' }).trim();
  return {
    base,
    tree,
    remote,
    queue,
    hasPending: () => existsSync(join(temp, 'state', 'pending.json')),
    setMaxSize(value) {
      maxSize = value;
    },
    setRestack(value) {
      restack = value;
    },
    read: () => readJson(state),
    update(fn) {
      const data = readJson(state);
      fn(data);
      writeJson(state, data);
    },
    run(...args) {
      const result = spawnSync('bash', [join(root, 'executor/core-batch.sh'), ...args], {
        cwd: root,
        encoding: 'utf8',
        env: {
          ...process.env,
          PATH: `${bin}:${process.env.PATH}`,
          CORE_BATCH_CHECKOUT: root,
          CORE_BATCH_REPO: repository,
          CORE_BATCH_REMOTE: remote,
          CORE_BATCH_MAX_SIZE: maxSize,
          CORE_BATCH_RESTACK: restack ? '1' : '0',
          CORE_BATCH_STATE_DIR: join(temp, 'state'),
          CORE_BATCH_QUEUE_FILE: existsSync(queue) ? queue : undefined,
          CORE_BATCH_AIUR_CLI: join(bin, 'aiur-main'),
          CORE_BATCH_AIUR_ROOT: root,
          CORE_BATCH_PC_RUNNER: join(bin, 'pc'),
          CORE_BATCH_NUC_RUNNER: join(bin, 'nuc'),
          CORE_BATCH_FIXTURE: state,
          CORE_BATCH_FIXTURE_REAL_GIT: realGit,
          CORE_BATCH_FIXTURE_SCRIPT: fixture,
        },
      });
      const output = `${result.stdout ?? ''}${result.stderr ?? ''}`;
      assert.match(output, /exit=\d+ core-batch \S+/, output);
      return { ...result, output };
    },
  };
}

function passes(result) {
  assert.equal(result.status, 0, result.output);
}

function runTests() {
  const temp = mkdtempSync(join(tmpdir(), 'core-batch-test.'));
  try {
    testLandingScenarios(temp, { setup, passes, git, checkout, commit });

    const protectedRestack = setup(temp, 'protected-restack', [[106, 'ops/executor/restack.ts']]);
    const protectedResult = protectedRestack.run();
    passes(protectedResult);
    assert.match(protectedResult.output, /#106: waiting for review of this head/);
    assert.equal(protectedRestack.read().writes.length, 0);

    const unresolved = setup(temp, 'unresolved-restack', [
      [151, 'waiting-stack'],
      [152, 'independent'],
    ]);
    unresolved.update((current) => {
      current.restackOrigins = {
        151: {
          __typename: 'BaseRefChangedEvent',
          id: 'retarget-151',
          previousRefName: 'aiur/150',
          currentRefName: 'main',
          createdAt: '2026-12-15T00:01:00Z',
        },
      };
    });
    const disabled = unresolved.run('--dry-run');
    passes(disabled);
    assert.match(disabled.output, /Core batch on \w+: \[151 152\]/);
    unresolved.setRestack(true);
    const heldRestack = unresolved.run();
    passes(heldRestack);
    assert.match(heldRestack.output, /Core batch on \w+: \[152\]/);
    const unrelatedBatch = unresolved.read().pulls.find((entry) => entry.number === 900);
    assert.ok(unrelatedBatch);
    assert.equal(
      git(unresolved.remote, 'diff', '--name-only', unresolved.base, unrelatedBatch.head.sha),
      'independent',
    );

    const successfulRestack = setup(temp, 'successful-restack', [
      [153, 'parent'],
      [154, 'child', { parent: 153 }],
    ]);
    const [parent, child] = successfulRestack.read().pulls;
    checkout(successfulRestack.tree, successfulRestack.base);
    git(successfulRestack.tree, 'merge', '--quiet', '--no-ff', '-m', 'Land parent', parent.head.sha);
    const landed = git(successfulRestack.tree, 'rev-parse', 'HEAD');
    git(
      successfulRestack.tree,
      'push',
      '--quiet',
      successfulRestack.remote,
      'HEAD:refs/heads/main',
      `${parent.head.sha}:refs/heads/${parent.head.ref}`,
      `${child.head.sha}:refs/heads/${child.head.ref}`,
    );
    successfulRestack.update((current) => {
      current.pulls = current.pulls.filter((entry) => entry.number !== parent.number);
      current.pulls[0].base.sha = landed;
      current.closedPulls = [
        {
          ...parent,
          state: 'closed',
          merged: true,
          merged_at: '2026-12-15T00:00:00Z',
          merge_commit_sha: landed,
          base: { ...parent.base, sha: successfulRestack.base },
        },
      ];
      current.restackOrigins = {
        154: {
          __typename: 'BaseRefChangedEvent',
          id: 'retarget-154',
          previousRefName: parent.head.ref,
          currentRefName: 'main',
          createdAt: '2026-12-15T00:01:00Z',
        },
      };
      current.trackHeads = true;
    });
    successfulRestack.setRestack(true);
    const rewritten = successfulRestack.run();
    passes(rewritten);
    assert.match(rewritten.output, /#154: rebased 1 PR\(s\) onto main/);
    assert.match(rewritten.output, /Core batch on \w+: \[\]/);
    const newHead = git(successfulRestack.remote, 'rev-parse', `refs/heads/${child.head.ref}`);
    assert.notEqual(newHead, child.head.sha);
    const refreshed = successfulRestack.run();
    passes(refreshed);
    assert.match(refreshed.output, /Core batch on \w+: \[154\]/);
    const refreshedBatch = successfulRestack.read().pulls.find((entry) => entry.number === 900);
    assert.ok(refreshedBatch);
    assert.equal(
      git(successfulRestack.remote, 'show', '-s', '--format=%P', refreshedBatch.head.sha).split(' ')[1],
      newHead,
    );

    let data;
    const ranked = setup(temp, 'live-queue', [
      [107, 'unranked', { labels: ['priority:1'] }],
      [108, 'second-set', { labels: ['priority:1'] }],
      [109, 'first-set', { labels: ['priority:2'] }],
    ]);
    rmSync(ranked.queue);
    ranked.update((current) => {
      current.aiurQueue = {
        schema_version: 1,
        status: 'running',
        queues: [{ items: [{ number: 109 }] }, { items: [{ number: 108 }] }],
      };
    });
    const ranking = ranked.run('--dry-run');
    passes(ranking);
    assert.match(ranking.output, /Core batch on \w+: \[109 108 107\]/);
    ranked.update((current) => delete current.aiurQueue);
    const unavailableQueue = ranked.run();
    assert.equal(unavailableQueue.status, 2, unavailableQueue.output);
    assert.match(unavailableQueue.output, /could not read the ranked Aiur queue/);
    assert.equal(ranked.read().writes.length, 0);
    assert.equal(ranked.read().runs.length, 0);

    const red = setup(temp, 'red', [
      [111, 'green-a'],
      [112, 'red', { ticket: 812 }],
      [113, 'green-b'],
    ]);
    red.update((current) => (current.finishRedCheck = current.pulls[1].head.sha));
    red.run();
    data = red.read();
    assert.equal(data.checks[data.finishRedCheck], 'failure', 'individual required turns red during batch tests');
    assert.deepEqual(data.runs[0].files, ['green-a', 'green-b', 'red']);
    assert.ok(
      data.runs.some(({ files }) => files.includes('red') && !files.includes('green-b')),
      'red PR is isolated',
    );
    assert.ok(
      data.runs.some(({ files }) => files.join(',') === 'green-a,green-b'),
      'combined survivors are retested',
    );
    const rework = data.writes.filter(({ path }) => path.endsWith('/comments'));
    assert.equal(rework.length, 1);
    assert.equal(rework[0].path, 'issues/812/comments');
    assert.match(rework[0].data.body, /PR #112/);
    assert.match(rework[0].data.body, /failed at `test`.*batch log/);
    const survivor = data.pulls.find((entry) => entry.number === 900);
    assert.ok(survivor);
    assert.deepEqual(git(red.remote, 'diff', '--name-only', red.base, survivor.head.sha).split('\n'), [
      'green-a',
      'green-b',
    ]);

    const interaction = setup(temp, 'interaction', [
      [114, 'left'],
      [115, 'right'],
    ]);
    interaction.update((current) => (current.incompatible = ['left', 'right']));
    interaction.run();
    data = interaction.read();
    assert.ok(
      data.runs.some(({ files }) => files.join(',') === 'right'),
      'right PR is proved on its own',
    );
    assert.equal(data.writes.filter(({ path }) => path.endsWith('/comments')).length, 0);
    const compatible = data.pulls.find((entry) => entry.number === 900);
    assert.ok(compatible);
    assert.equal(git(interaction.remote, 'diff', '--name-only', interaction.base, compatible.head.sha), 'left');

    const drift = setup(temp, 'head-drift', [
      [121, 'one'],
      [122, 'two'],
    ]);
    passes(drift.run());
    const old = drift.read().pulls.find((entry) => entry.number === 900);
    checkout(drift.tree, drift.read().pulls[0].head.sha);
    const moved = commit(drift.tree, 'moved');
    git(drift.tree, 'push', '--quiet', drift.remote, 'HEAD:refs/pull/121/head');
    drift.update((current) => {
      current.checks[old.head.sha] = 'success';
      current.pulls[0].head.sha = moved;
    });
    drift.run();
    assert.equal(drift.read().pulls.find((entry) => entry.number === 900).state, 'closed');
    assert.equal(git(drift.remote, 'rev-parse', 'main'), drift.base, 'stale candidate head cannot land');

    const held = setup(temp, 'added-hold', [[126, 'one']]);
    passes(held.run());
    held.update((current) => {
      current.checks[current.pulls.at(-1).head.sha] = 'success';
      current.issues[126].labels.push(...labels('hold-for-look'));
    });
    held.run();
    assert.equal(held.read().pulls.find((entry) => entry.number === 900).state, 'closed');
    assert.equal(git(held.remote, 'rev-parse', 'main'), held.base, 'a held candidate cannot land');

    const stacked = setup(temp, 'held-ancestor', [
      [127, 'held-parent', { labels: ['hold-for-look'] }],
      [128, 'ready-child', { parent: 127 }],
      [129, 'independent'],
    ]);
    passes(stacked.run());
    const stackedBatch = stacked.read().pulls.find((entry) => entry.number === 900);
    assert.ok(stackedBatch);
    assert.equal(
      git(stacked.remote, 'diff', '--name-only', stacked.base, stackedBatch.head.sha),
      'independent',
      'a ready child cannot bring a held ancestor into the batch',
    );

    const forked = setup(temp, 'fork-ancestor', [
      [131, 'fork-parent'],
      [132, 'fork-child', { parent: 131 }],
      [133, 'independent'],
    ]);
    const [forkParent, forkChild] = forked.read().pulls;
    checkout(forked.tree, forkChild.head.sha);
    git(forked.tree, 'rm', '--quiet', 'fork-parent');
    git(forked.tree, 'commit', '--quiet', '-m', 'Remove fork content');
    const forkChildHead = git(forked.tree, 'rev-parse', 'HEAD');
    git(forked.tree, 'push', '--quiet', forked.remote, 'HEAD:refs/pull/132/head');
    git(forked.tree, 'merge-base', '--is-ancestor', forkParent.head.sha, forkChildHead);
    assert.equal(git(forked.tree, 'ls-tree', '--name-only', forkChildHead, 'fork-parent'), '');
    forked.update((current) => {
      current.pulls[0].head.repo.full_name = 'fixture/fork';
      current.pulls[1].head.sha = forkChildHead;
      current.checks[forkChildHead] = 'queued';
    });
    passes(forked.run());
    const forkBatch = forked.read().pulls.find((entry) => entry.number === 900);
    assert.ok(forkBatch);
    assert.equal(git(forked.remote, 'diff', '--name-only', forked.base, forkBatch.head.sha), 'independent');

    const readyStack = setup(temp, 'ready-ancestor', [
      [141, 'ready-parent'],
      [142, 'ready-child', { parent: 141 }],
    ]);
    passes(readyStack.run());
    data = readyStack.read();
    assert.equal(data.runs.length, 1);
    assert.deepEqual(
      data.runs[0].parents,
      data.pulls.slice(0, 2).map((entry) => entry.head.sha),
      'a ready ancestor and its child enter the same ordered batch',
    );

    const rejectedStack = setup(temp, 'red-ancestor', [
      [143, 'red'],
      [144, 'ready-child', { parent: 143 }],
      [145, 'independent'],
    ]);
    passes(rejectedStack.run());
    const rejectedBatch = rejectedStack.read().pulls.find((entry) => entry.number === 900);
    assert.ok(rejectedBatch);
    assert.equal(
      git(rejectedStack.remote, 'diff', '--name-only', rejectedStack.base, rejectedBatch.head.sha),
      'independent',
      'a child cannot reintroduce an ancestor rejected during bisection',
    );

    const hosted = setup(temp, 'hosted-red', [[125, 'first head']]);
    passes(hosted.run());
    hosted.update((current) => (current.checks[current.pulls.at(-1).head.sha] = 'failure'));
    hosted.run();
    assert.ok(hosted.read().writes.some(({ path }) => path === 'issues/125/comments'));
    checkout(hosted.tree, hosted.read().pulls[0].head.sha);
    const corrected = commit(hosted.tree, 'corrected head');
    git(hosted.tree, 'push', '--quiet', hosted.remote, 'HEAD:refs/pull/125/head');
    hosted.update((current) => (current.pulls[0].head.sha = corrected));
    passes(hosted.run());
    assert.ok(hosted.read().pulls.some((entry) => entry.number === 901 && entry.state === 'open'));

    const interrupted = setup(temp, 'hosted-interrupted', [[137, 'one']]);
    passes(interrupted.run());
    interrupted.update((current) => {
      current.checks[current.pulls.at(-1).head.sha] = 'failure';
      current.hostedJobs = [
        { name: 'workspace', conclusion: 'timed_out' },
        { name: 'App design parity (advisory)', conclusion: 'failure' },
      ];
    });
    passes(interrupted.run());
    assert.equal(
      interrupted.read().writes.some(({ path }) => path.endsWith('/comments')),
      false,
    );
    passes(interrupted.run());
    assert.ok(
      interrupted.read().pulls.some((entry) => entry.number === 901 && entry.state === 'open'),
      'an interrupted hosted run leaves the same member eligible to retry',
    );

    const fallback = setup(temp, 'pc-request', [[124, 'one', { labels: ['pc:ci'] }]]);
    fallback.update((current) => (current.runnerExits = { pc: 75 }));
    passes(fallback.run('--include-pc'));
    assert.deepEqual(
      fallback.read().runs.map(({ runner }) => runner),
      ['pc', 'nuc'],
    );
    assert.ok(fallback.read().pulls.some((entry) => entry.number === 900));

    const infrastructure = setup(temp, 'infrastructure', [
      [131, 'one'],
      [132, 'two'],
    ]);
    infrastructure.update((current) => (current.runnerExits = { pc: 2, nuc: 2 }));
    infrastructure.run();
    assert.deepEqual(
      infrastructure.read().runs.map(({ runner }) => runner),
      ['pc', 'nuc'],
      'runner infrastructure failure does not bisect',
    );
    assert.equal(infrastructure.read().writes.length, 0, 'runner infrastructure failure does not send PRs to rework');

    console.log('core batch integration passed');
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
}

const [command, ...args] = process.argv.slice(2);
if (command === 'aiur-main') {
  assert.deepEqual(args, ['queue', 'show', '--json']);
  const snapshot = readJson(process.env.CORE_BATCH_FIXTURE).aiurQueue;
  if (snapshot) console.log(JSON.stringify(snapshot));
  else process.exitCode = 1;
} else if (command === 'gh') {
  const response = mockGithub(args);
  assert.notEqual(response, undefined, `Missing fixture response for ${args.join(' ')}`);
  console.log(args.includes('--paginate') ? response : JSON.stringify(response));
} else if (command === 'pc' || command === 'nuc') {
  process.exitCode = mockRunner(command, ...args);
} else {
  runTests();
}
