import { createHash } from 'node:crypto';

import { redact } from '@ogm/config';
import { ImportRunId, ImportRunView } from '@ogm/contracts';
import { expect, it, vi } from 'vitest';

import { gm, tempDir } from '../helpers.js';

const { inspectSource, createImportPorts, readOperatorImportFile } = vi.hoisted(() => ({
  inspectSource: vi.fn(),
  createImportPorts: vi.fn(),
  readOperatorImportFile: vi.fn(),
}));

vi.mock('../../src/external-import/plan-source.js', async (original) => ({
  ...(await original<typeof import('../../src/external-import/plan-source.js')>()),
  inspectSource,
}));
vi.mock('../../src/external-import/flow-host.js', () => ({ createImportPorts, readOperatorImportFile }));

it('plans from the CLI without opening host ports and reads the saved run through import-status', async () => {
  const cwd = tempDir('gm-url-import-');
  const env = { GH_TOKEN: 'fixture-credential' };
  const source = { repository: 'example/fixture', id: 48, revision: 'a'.repeat(40) };
  const files = {
    LICENSE: 'Asset-free fixture released by its authors under CC0-1.0.\n',
    'package.json': JSON.stringify({
      packageManager: 'pnpm@10.24.0',
      scripts: { build: 'vite build' },
      devDependencies: { vite: '7.2.6' },
    }),
    'pnpm-lock.yaml': 'lockfileVersion: 9.0\n',
  };
  const evidenceDigests = Object.fromEntries(
    Object.entries(files).map(([path, contents]) => [path, createHash('sha256').update(contents).digest('hex')]),
  );
  const evidence = vi.fn();
  inspectSource.mockResolvedValue({
    source,
    treeDigest: 'b'.repeat(64),
    files,
    evidenceDigests,
    evidence,
    unsupported: false,
  });
  const stateFlags = ['--state-dir', 'operator/imports', '--json'];
  const result = await gm(
    [
      'games',
      'import',
      'https://github.com/Example/Fixture.git/',
      '--slug',
      'cli-import-fixture',
      '--dry-run',
      ...stateFlags,
    ],
    { cwd, env },
  );

  expect(result).toMatchObject({ code: 0, err: [], out: [expect.any(String)] });
  const plan = JSON.parse(result.out[0]!);
  expect(plan).toMatchObject({
    source,
    treeDigest: 'b'.repeat(64),
    planDigest: expect.stringMatching(/^[0-9a-f]{64}$/u),
    target: { repository: 'its-everdred/cli-import-fixture', visibility: 'private' },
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
    evidence: evidenceDigests,
    hostSteps: ['provision', 'adapt', 'build', 'conformance', 'register', 'complete'],
  });
  const id = ImportRunId.parse(plan.id);
  const status = await gm(['games', 'import-status', '--run', id, ...stateFlags], { cwd, env });
  expect(status).toMatchObject({ code: 0, err: [], out: [expect.any(String)] });
  expect(ImportRunView.parse(JSON.parse(status.out[0]!))).toMatchObject({
    id,
    source,
    target: plan.target,
    status: 'planned',
    currentStage: 'rights',
    receipts: [{ stage: 'inspect', outcome: 'passed', evidenceDigest: plan.planDigest }],
  });
  expect(inspectSource).toHaveBeenCalledExactlyOnceWith(
    'https://github.com/example/fixture',
    expect.any(Object),
    undefined,
  );
  expect(evidence).not.toHaveBeenCalled();
  expect(createImportPorts).not.toHaveBeenCalled();
  expect(readOperatorImportFile).not.toHaveBeenCalled();
  expect(result.out[0]).not.toContain(env.GH_TOKEN);
  expect(status.out[0]).not.toContain(cwd);
  if (redact('OGM_PRINT_IMPORT_FIXTURE_PLAN') === '<set>') console.log(result.out[0]);
});
