import { readFileSync } from 'node:fs';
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
