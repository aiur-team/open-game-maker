import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';
import { parse } from 'yaml';

import { workspacePackages } from '../../../.github/scripts/browser-suites.mjs';
import { checksIn, prebuiltChecks } from '../../../.github/scripts/prebuilt-checks.mjs';

const root = fileURLToPath(new URL('../../../', import.meta.url));
const { jobs } = parse(readFileSync(join(root, '.github/workflows/ci.yml'), 'utf8'));
type Step = { run?: string };

it('typechecks every package once and runs each package test script in exactly one job', () => {
  const packages = [...workspacePackages(root)].map(([name, { manifest }]) => ({ name, scripts: manifest.scripts }));
  // The voice host has its own job.
  const all = (script: string) =>
    packages.filter(({ name, scripts }) => name !== '@ogm/voice-host' && scripts?.[script]).map(({ name }) => name);
  const selected = (script: string) =>
    ['workspace', 'workspace_apps', 'workspace_web', 'ops'].flatMap((job) =>
      (jobs[job].steps as Step[])
        .filter((step) => step.run?.endsWith(` run ${script}`))
        .flatMap((step) => {
          const filters = [...step.run!.matchAll(/--filter '?([^' ]+)'?/g)].map((match) => match[1]!);
          const only = filters.filter((filter) => !filter.startsWith('!'));
          return all(script).filter(
            (name) => (only.length === 0 || only.includes(name)) && !filters.includes(`!${name}`),
          );
        }),
    );
  expect(all('test').length).toBeGreaterThan(50);
  expect(selected('test').sort()).toEqual(all('test').sort());
  expect(selected('typecheck').sort()).toEqual(all('typecheck').sort());
});

it('still runs the checks inside the pre-scripts it turns off', () => {
  expect(checksIn('tsc -b && pnpm run build:starters')).toEqual([]);
  expect(checksIn('pnpm --filter @ogm/contracts --filter @ogm/config build && pnpm build')).toEqual([]);
  expect(checksIn('pnpm build && node scripts/emit-schema.mjs --check')).toEqual([
    'node scripts/emit-schema.mjs --check',
  ]);
  expect(checksIn('pnpm --filter @ogm/config test')).toEqual(['pnpm --filter @ogm/config test']);
  expect(prebuiltChecks(root).map(({ name, command }) => `${name}: ${command}`)).toContain(
    '@gm/sdk: node scripts/list-pixelfx.mjs --check',
  );
  const steps = (jobs.workspace.steps as Step[]).map((step) => step.run ?? '');
  const checks = steps.indexOf('node .github/scripts/prebuilt-checks.mjs');
  expect(checks).toBeGreaterThan(-1);
  expect(checks).toBeLessThan(steps.findIndex((run) => run.includes('enable-pre-post-scripts=false')));
});

/** Runs a package script with a stand-in for each command, and gives the commands it started. */
function runScript(path: string, script: string, env: Record<string, string>, failing = '') {
  const dir = mkdtempSync(join(tmpdir(), 'ogm-browser-script-'));
  try {
    const log = join(dir, 'calls');
    for (const name of ['bash', 'node', 'playwright', 'pnpm', 'vite', 'vitest'])
      writeFileSync(
        join(dir, name),
        `#!/bin/sh\necho "${name} $*" >> "${log}"\ncase "${name} $*" in ${failing || 'none'}*) exit 1;; esac\n`,
        { mode: 0o755 },
      );
    const command = JSON.parse(readFileSync(join(root, path, 'package.json'), 'utf8')).scripts[script] as string;
    const { status } = spawnSync('/bin/sh', ['-c', command], { env: { PATH: dir, ...env } });
    return { status, calls: existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n') : [] };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
const builds = (calls: string[]) => calls.filter((call) => /^pnpm .*\b(?:build|prepare:browser)\b/.test(call));

it('uses the restored build in the browser jobs on CI and builds everywhere else', () => {
  for (const path of ['packages/gm-verify', 'apps/web']) {
    const ci = runScript(path, 'pretest:browser', { CI: '1' });
    expect(ci.status, path).toBe(0);
    expect(builds(ci.calls), path).toEqual([]);
    expect(builds(runScript(path, 'pretest:browser', {}).calls), path).toHaveLength(1);
  }
  // The tests serve games from another port than the restored web app asks, so only that app is bundled again.
  const { calls } = runScript('apps/web', 'pretest:browser', { CI: '1' });
  expect(calls.slice(-2)).toEqual(['vite build', 'node e2e/support/stage-prototype-fixture.mjs']);
  expect(runScript('apps/web', 'pretest:browser', { CI: '1' }, "'vite build'").status).toBe(1);
});

it('runs the unsharded web browser tests in exactly one shard, and fails that shard with them', () => {
  const unsharded = (shard: string) =>
    runScript('apps/web', 'test:browser', { OGM_WEB_E2E_SHARD: shard }).calls.filter((call) =>
      /^(?:vitest run|playwright test --config system)/.test(call),
    ).length;
  const shards = (
    JSON.parse(readFileSync(join(root, '.github/browser-shards.json'), 'utf8')) as { web_shard?: string }[]
  ).flatMap(({ web_shard: shard }) => shard ?? []);
  expect(shards.length).toBeGreaterThan(1);
  expect(shards.map(unsharded)).toEqual(shards.map((_, index) => (index === 0 ? 2 : 0)));
  expect(unsharded('')).toBe(2);
  for (const shard of shards) {
    const run = (failing: string) =>
      runScript('apps/web', 'test:browser', { OGM_WEB_E2E_SHARD: shard }, failing).status;
    expect(run('')).toBe(0);
    expect(run("'node e2e/support/run-browser-tests.mjs'")).toBe(1);
  }
  for (const failing of ["'vitest run'", "'playwright test --config system'"])
    expect(runScript('apps/web', 'test:browser', { OGM_WEB_E2E_SHARD: shards[0]! }, failing).status).toBe(1);
});
