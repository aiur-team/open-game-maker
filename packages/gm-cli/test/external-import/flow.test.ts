import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { join } from 'node:path';

import { expect, it, vi } from 'vitest';

import { ImportRunView, type ImportRunReceiptUpdate } from '@ogm/contracts';

import { runApiImport, type ImportRunOperator } from '../../src/external-import/flow-api.js';
import type { ImportPlan, RightsApproval, SourceReader } from '../../src/external-import/flow-plan.js';
import { FileImportStore } from '../../src/external-import/flow-store.js';
import {
  ImportBlocked,
  initialImport,
  planImport,
  runImport,
  type ImportPorts,
} from '../../src/external-import/flow.js';
import { tempDir } from '../helpers.js';

const sha256 = (text: string) => createHash('sha256').update(text).digest('hex');
const request = {
  upstreamUrl: 'https://github.com/Example/Fixture.git/',
  slug: 'cc0-import-fixture',
  title: 'Original fixture',
};
const source = { repository: 'example/fixture', id: 83, revision: 'a'.repeat(40) };
const target = { repository: `its-everdred/${request.slug}`, id: 97, visibility: 'private' } as const;
const candidate = { revision: 'b'.repeat(40), adapterDigest: 'd'.repeat(64), coreRevision: 'e'.repeat(40) };
const game = {
  gameId: 'g_a1b2c3d4-1234-4234-8234-123456789abc',
  slug: request.slug,
  repositoryId: target.id,
  path: '',
  visibility: 'private',
  repoVisibility: 'private',
} as const;

function fixture() {
  const files: Record<string, string> = {
    LICENSE: 'Dedicated by the fixture authors to the public domain under CC0-1.0.\n',
    'index.html': '<main><button>Play</button></main>\n',
    'package.json': JSON.stringify({
      packageManager: 'pnpm@10.24.0',
      scripts: { build: 'vite build' },
      engines: { node: '>=24' },
      devDependencies: { vite: '7.2.6' },
    }),
    'pnpm-lock.yaml': 'lockfileVersion: 9.0\n',
  };
  const evidence = (paths: readonly string[]) =>
    Object.fromEntries(paths.filter((path) => Object.hasOwn(files, path)).map((path) => [path, sha256(files[path]!)]));
  const readSource = vi.fn<SourceReader>(async () => ({
    source,
    treeDigest: 'c'.repeat(64),
    files,
    evidenceDigests: evidence(Object.keys(files)),
    unsupported: false,
    evidence: async (paths: readonly string[]) => evidence(paths),
  }));
  return { files, readSource };
}

function approval(plan: ImportPlan): RightsApproval {
  return {
    planDigest: plan.planDigest,
    distribution: 'private',
    reviewed: { source: true, history: true, assets: true, dependencies: true, attribution: true },
    evidence: { ...plan.evidence },
  };
}

function recordingHost(losses: { create?: 'before' | 'after'; register?: boolean } = {}) {
  const actions: string[] = [];
  const repos = new Map<string, { claim: string; result: typeof target }>();
  const games = new Map<string, { claim: string; result: typeof game }>();
  const ports: ImportPorts = {
    provision: {
      async run(input) {
        actions.push('create repo');
        if (repos.has(input.plan.target.repository)) throw new ImportBlocked('repository_collision');
        await input.beginWrite();
        if (losses.create === 'before') throw new Error('connection lost before repo creation was observed');
        repos.set(target.repository, { claim: input.claimDigest, result: target });
        if (losses.create === 'after') throw new Error('repo creation response lost');
        return target;
      },
      async reconcile(input) {
        actions.push('look up repo');
        const saved = repos.get(input.plan.target.repository);
        if (saved && saved.claim !== input.claimDigest) throw new ImportBlocked('repository_collision');
        return saved?.result;
      },
    },
    adapt: {
      async run(input) {
        actions.push('adapt');
        expect(input.results.provision?.id).toBe(target.id);
        await input.beginWrite(candidate);
        return candidate;
      },
    },
    build: {
      async run(input) {
        actions.push('build');
        return { sourceRevision: input.results.adapt!.revision, artifactDigest: 'f'.repeat(64) };
      },
    },
    conformance: {
      async run(input) {
        actions.push('check conformance');
        expect(input.results.build?.artifactDigest).toBe('f'.repeat(64));
        return { reportDigest: '1'.repeat(64) };
      },
    },
    register: {
      async run(input) {
        actions.push('register root');
        if (games.has(input.plan.request.slug)) throw new ImportBlocked('repository_collision');
        expect(input.results.conformance?.reportDigest).toBe('1'.repeat(64));
        await input.beginWrite();
        games.set(request.slug, { claim: input.claimDigest, result: game });
        if (losses.register) throw new Error('registration response lost');
        return game;
      },
      async reconcile(input) {
        actions.push('look up registration');
        const saved = games.get(input.plan.request.slug);
        if (saved && saved.claim !== input.claimDigest) throw new ImportBlocked('repository_collision');
        return saved?.result;
      },
    },
    complete: {
      async run(input) {
        actions.push('verify private Play');
        expect(input.results.register).toEqual(game);
        return { playDigest: '2'.repeat(64) };
      },
    },
  };
  return { actions, repos, games, ports };
}

it('plans the pinned Vite recipe without repository, build or registry writes', async () => {
  const { readSource } = fixture();
  const host = recordingHost();
  const plan = await planImport(request, readSource);

  expect(readSource.mock.calls).toEqual([['https://github.com/example/fixture']]);
  expect(plan).toMatchObject({
    source,
    target: { repository: target.repository, visibility: 'private' },
    candidate: {
      family: 'vite',
      packageManager: 'pnpm',
      version: '10.24.0',
      build: {
        install: [{ command: 'pnpm', args: ['install', '--frozen-lockfile'] }],
        build: [{ command: 'pnpm', args: ['run', 'build'] }],
        artifact: 'dist',
      },
    },
    blockers: [{ stage: 'rights', code: 'rights_review_required' }],
  });
  expect(host.actions).toEqual([]);
  expect(host.repos.size).toBe(0);
  expect(host.games.size).toBe(0);
});

const hasFlock = spawnSync('flock', ['--version'], { stdio: 'ignore' }).status === 0;

const hostTest = it.skipIf(!hasFlock);

hostTest.each(['approval missing', 'license missing', 'digest changed'] as const)(
  'blocks with rights_review_required before a write when %s',
  async (scenario) => {
    const { readSource, files } = fixture();
    if (scenario === 'license missing') delete files.LICENSE;
    const plan = await planImport(request, readSource);
    const rights = scenario === 'approval missing' ? undefined : approval(plan);
    if (scenario === 'digest changed') files.LICENSE = 'Different file bytes.\n';
    const store = new FileImportStore(join(tempDir(), 'imports'));
    store.save(initialImport(plan));
    const { actions, ports } = recordingHost();

    const view = await runImport(plan.id, { store, readSource, ports, rights });
    expect(view).toMatchObject({
      status: 'blocked',
      blockers: [{ stage: 'rights', code: 'rights_review_required' }],
    });
    expect(view.receipts.map(({ stage }) => stage)).toEqual(['inspect']);
    expect(actions).toEqual([]);
    if (scenario === 'digest changed')
      expect(readSource).toHaveBeenLastCalledWith('https://github.com/example/fixture', source);
  },
);

hostTest('requires recipe input before a write if the source has conflicting lockfiles', async () => {
  const { readSource, files } = fixture();
  files['package-lock.json'] = '{}\n';
  const plan = await planImport(request, readSource);
  expect(plan.candidate).toBeNull();
  expect(plan.signals.lockfiles).toEqual(['pnpm-lock.yaml', 'package-lock.json']);
  const store = new FileImportStore(join(tempDir(), 'imports'));
  store.save(initialImport(plan));
  const { actions, ports } = recordingHost();

  const view = await runImport(plan.id, { store, readSource, ports, rights: approval(plan) });
  expect(view).toMatchObject({ status: 'blocked', blockers: [{ stage: 'inspect', code: 'recipe_needs_input' }] });
  expect(actions).toEqual([]);
});

hostTest.each([false, true])('finishes with one private root game when writes lose responses = %s', async (lost) => {
  const { readSource } = fixture();
  const plan = await planImport(request, readSource);
  const dir = join(tempDir(), 'imports');
  const store = new FileImportStore(dir);
  store.save(initialImport(plan));
  const { actions, repos, games, ports } = recordingHost(lost ? { create: 'after', register: true } : {});

  let view = await runImport(plan.id, { store, readSource, ports, rights: approval(plan) });
  if (lost) {
    expect(view).toMatchObject({ status: 'blocked', blockers: [{ stage: 'provision', code: 'outcome_unknown' }] });
    expect(store.read(plan.id).intent?.stage).toBe('provision');
    view = await runImport(plan.id, { store: new FileImportStore(dir), readSource, ports });
    expect(view).toMatchObject({ status: 'blocked', blockers: [{ stage: 'register', code: 'outcome_unknown' }] });
    expect(new FileImportStore(dir).read(plan.id).intent?.stage).toBe('register');
    view = await runImport(plan.id, { store: new FileImportStore(dir), readSource, ports });
  }
  expect(view).toMatchObject({
    status: 'complete',
    currentStage: 'complete',
    source,
    target: { ...target, revision: candidate.revision },
    gameId: game.gameId,
  });
  expect(view.receipts.map(({ stage, outcome }) => [stage, outcome])).toEqual(
    ['inspect', 'rights', 'provision', 'adapt', 'build', 'conformance', 'register', 'complete'].map((stage) => [
      stage,
      'passed',
    ]),
  );
  expect(view.receipts.find(({ stage }) => stage === 'build')?.artifactDigest).toBe('f'.repeat(64));
  expect(repos.size).toBe(1);
  expect(games.size).toBe(1);
  expect(games.get(request.slug)?.result).toEqual(game);
  expect(actions).toEqual([
    'create repo',
    ...(lost ? ['look up repo'] : []),
    'adapt',
    'build',
    'check conformance',
    'register root',
    ...(lost ? ['look up registration'] : []),
    'verify private Play',
  ]);
  await expect(runImport(plan.id, { store: new FileImportStore(dir), readSource, ports })).resolves.toEqual(view);
});

hostTest('retries preparation after an error before the external write starts', async () => {
  const { readSource } = fixture();
  const plan = await planImport(request, readSource);
  const dir = join(tempDir(), 'imports');
  const store = new FileImportStore(dir);
  store.save(initialImport(plan));
  const host = recordingHost();
  const create = host.ports.provision.run;
  host.ports.provision.run = vi.fn(create).mockRejectedValueOnce(new Error('GitHub preflight unavailable'));

  const first = await runImport(plan.id, { store, readSource, ports: host.ports, rights: approval(plan) });
  expect(first).toMatchObject({ status: 'failed', blockers: [{ stage: 'provision', code: 'stage_failed' }] });
  expect(store.read(plan.id).intent?.writeStarted).toBeUndefined();
  const resumed = await runImport(plan.id, { store: new FileImportStore(dir), readSource, ports: host.ports });
  expect(resumed.status).toBe('complete');
  expect(host.actions.filter((action) => action.includes('repo'))).toEqual(['create repo']);
});

hostTest('retries registration only after the API definitively refuses the write', async () => {
  const { readSource } = fixture();
  const plan = await planImport(request, readSource);
  const dir = join(tempDir(), 'imports');
  const store = new FileImportStore(dir);
  store.save(initialImport(plan));
  const { actions, ports } = recordingHost();
  ports.register.run = vi.fn(ports.register.run).mockImplementationOnce(async (input) => {
    await input.beginWrite();
    throw new ImportBlocked('host_required', true);
  });

  const first = await runImport(plan.id, { store, readSource, ports, rights: approval(plan) });
  expect(first.blockers).toEqual([{ stage: 'register', code: 'host_required' }]);
  expect(store.read(plan.id).intent).toBeUndefined();
  const view = await runImport(plan.id, { store: new FileImportStore(dir), readSource, ports });
  expect(view.status).toBe('complete');
  expect(actions.filter((action) => action.includes('register') || action.includes('registration'))).toEqual([
    'register root',
  ]);
});

hostTest('reports a source outage before any write and preserves the reviewed plan', async () => {
  const { readSource } = fixture();
  const plan = await planImport(request, readSource);
  const store = new FileImportStore(join(tempDir(), 'imports'));
  store.save(initialImport(plan));
  const { actions, ports } = recordingHost();
  readSource.mockRejectedValueOnce(new Error('GitHub unavailable'));
  const blocked = await runImport(plan.id, { store, readSource, ports, rights: approval(plan) });
  expect(blocked.blockers).toEqual([{ stage: 'rights', code: 'source_unavailable' }]);
  expect(actions).toEqual([]);
});

hostTest('reconciles uncertain creation read-only and preserves an unidentified repository', async () => {
  const { readSource } = fixture();
  const plan = await planImport(request, readSource);
  const dir = join(tempDir(), 'imports');
  const store = new FileImportStore(dir);
  store.save(initialImport(plan));
  const { actions, repos, games, ports } = recordingHost({ create: 'before' });

  await runImport(plan.id, { store, readSource, ports, rights: approval(plan) });
  const unobserved = await runImport(plan.id, { store: new FileImportStore(dir), readSource, ports });
  expect(unobserved.blockers).toEqual([{ stage: 'provision', code: 'outcome_unknown' }]);
  const previous = { claim: 'foreign import claim', result: { ...target, id: 97 } };
  repos.set(target.repository, previous);
  const collision = await runImport(plan.id, { store: new FileImportStore(dir), readSource, ports });
  expect(collision.blockers).toEqual([{ stage: 'provision', code: 'repository_collision' }]);
  expect(repos.get(target.repository)).toEqual(previous);
  expect(games.size).toBe(0);
  expect(actions).toEqual(['create repo', 'look up repo', 'look up repo']);
});

const remoteId = 'imp_a1b2c3d4-1234-4234-8234-123456789abc';

function apiRun() {
  const normalizedRequest = { ...request, upstreamUrl: 'https://github.com/example/fixture' };
  let run = ImportRunView.parse({
    schemaVersion: 1,
    id: remoteId,
    revision: 0,
    status: 'planned',
    currentStage: 'inspect',
    source: { repository: source.repository },
    target: { repository: target.repository, visibility: 'private' },
    attempt: 0,
    cancelRequested: false,
    updatedAt: '2026-12-15T20:00:00.000Z',
    blockers: [],
    receipts: [],
  });
  const pending = () => ({ run, request: normalizedRequest });
  const cancel = () => {
    run = { ...run, cancelRequested: true, revision: run.revision + 1 };
  };
  const operator: ImportRunOperator = {
    read: vi.fn(async () => pending()),
    claim: vi.fn(async (revision) => {
      expect(revision).toBe(run.revision);
      run = { ...run, status: 'running', revision: revision + 1, attempt: run.attempt + 1 };
      return { ...pending(), lease: { token: 'a1b2c3d4-1234-4234-8234-123456789abc', expiresAt: run.updatedAt } };
    }),
    update: vi.fn(async ({ revision, progress }) => {
      if (revision !== run.revision) return undefined;
      run = { ...run, ...progress, revision: revision + 1 };
      return run;
    }),
  };
  return { operator, pending, cancel };
}

hostTest('stops when cancellation invalidates the lease check immediately before a repo write', async () => {
  const { readSource } = fixture();
  const host = recordingHost();
  const { operator, pending, cancel } = apiRun();
  const store = new FileImportStore(join(tempDir(), 'api-imports'));
  const plan = await planImport(request, readSource);
  host.ports.provision.run = async (input) => {
    cancel();
    await input.beginWrite();
    host.actions.push('create repo');
    return target;
  };

  const view = await runApiImport(remoteId, operator, { store, readSource, ports: host.ports, rights: approval(plan) });

  expect(view).toMatchObject({ status: 'cancelled', currentStage: 'provision', cancelRequested: true });
  expect(view.receipts.map(({ stage }) => stage)).toEqual(['inspect', 'rights']);
  expect(pending().run).toEqual(view);
  expect(host.actions).toEqual([]);
  expect(store.read(remoteId).intent?.writeStarted).toBeUndefined();
});

hostTest('replays a locally committed receipt after API lease loss without repeating the external write', async () => {
  const { readSource } = fixture();
  const host = recordingHost();
  const { operator } = apiRun();
  const store = new FileImportStore(join(tempDir(), 'api-imports'));
  const plan = await planImport(request, readSource);
  const update = operator.update.bind(operator);
  let dropReceipt = true;
  operator.update = async (input: ImportRunReceiptUpdate) => {
    if (dropReceipt && input.progress.receipts.some(({ stage }) => stage === 'provision')) {
      dropReceipt = false;
      return undefined;
    }
    return update(input);
  };
  const options = { store, readSource, ports: host.ports, rights: approval(plan) };

  await expect(runApiImport(remoteId, operator, options)).rejects.toMatchObject({ code: 'import_busy' });
  expect(store.read(remoteId).view.receipts.at(-1)?.stage).toBe('provision');
  const complete = await runApiImport(remoteId, operator, options);

  expect(complete).toMatchObject({ status: 'complete', gameId: game.gameId });
  expect(host.actions.filter((action) => action === 'create repo')).toHaveLength(1);
});

hostTest(
  'blocks a claimed import with missing local evidence and avoids repository or registration writes',
  async () => {
    const { readSource } = fixture();
    const host = recordingHost();
    const { operator } = apiRun();
    const options = { readSource, ports: host.ports };
    const oldState = new FileImportStore(join(tempDir(), 'original'));
    const emptyState = new FileImportStore(join(tempDir(), 'empty'));

    const first = await runApiImport(remoteId, operator, { ...options, store: oldState });
    expect(first.blockers).toEqual([{ stage: 'rights', code: 'rights_review_required' }]);
    const recovered = await runApiImport(remoteId, operator, { ...options, store: emptyState });

    expect(recovered.blockers).toEqual([{ stage: 'rights', code: 'outcome_unknown' }]);
    expect(recovered.receipts).toEqual(first.receipts);
    expect(readSource).toHaveBeenCalledTimes(1);
    expect(host.actions).toEqual([]);
  },
);

hostTest('renews the remote lease while a build runs longer than its initial lease', async () => {
  const { readSource } = fixture();
  const host = recordingHost();
  const { operator } = apiRun();
  const store = new FileImportStore(join(tempDir(), 'api-imports'));
  const plan = await planImport(request, readSource);
  const update = operator.update.bind(operator);
  const lease = 15 * 60_000;
  vi.useFakeTimers();
  try {
    let expiresAt = Date.now() + lease;
    operator.update = async (input) => {
      if (Date.now() >= expiresAt) return undefined;
      const view = await update(input);
      if (view?.status === 'running') expiresAt = Date.now() + lease;
      return view;
    };
    const build = host.ports.build.run;
    host.ports.build.run = async (input) => {
      await new Promise((resolve) => setTimeout(resolve, lease + 1));
      return build(input);
    };
    const result = expect(
      runApiImport(remoteId, operator, { store, readSource, ports: host.ports, rights: approval(plan) }),
    ).resolves.toMatchObject({ status: 'complete', gameId: game.gameId });
    await vi.advanceTimersByTimeAsync(lease + 1);
    await result;
    expect(vi.getTimerCount()).toBe(0);
  } finally {
    vi.useRealTimers();
  }
});

hostTest('records a completed in-flight repository receipt and cancels before adaptation', async () => {
  const { readSource } = fixture();
  const host = recordingHost();
  const { operator, cancel } = apiRun();
  const store = new FileImportStore(join(tempDir(), 'api-imports'));
  const plan = await planImport(request, readSource);
  const provision = host.ports.provision.run;
  host.ports.provision.run = async (input) => {
    const repo = await provision(input);
    cancel();
    return repo;
  };
  const view = await runApiImport(remoteId, operator, { store, readSource, ports: host.ports, rights: approval(plan) });
  expect(view).toMatchObject({ status: 'cancelled', currentStage: 'provision', target });
  expect(view.receipts.map(({ stage }) => stage)).toEqual(['inspect', 'rights', 'provision']);
  expect(host.actions).toEqual(['create repo']);
});
