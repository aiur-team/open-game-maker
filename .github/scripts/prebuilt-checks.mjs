// CI restores one workspace build and then runs `typecheck` and `test` without their pre-scripts, which rebuild every
// dependency again (#3637). Some pre-scripts also check generated files. This runs those parts once, so a check that is
// added to a pre-script later still runs in CI.
//
//   node prebuilt-checks.mjs [--list] [root]
import { spawnSync } from 'node:child_process';
import { dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

import { workspacePackages } from './browser-suites.mjs';

// Commands the `build` job has already run: a project build, or a package's own `build` or `build:*` script.
const build = /^(?:tsc -b|pnpm (?:run )?build(?::[\w-]+)?|pnpm(?: --filter \S+)+ build(?::[\w-]+)?)$/;

/** The parts of a pre-script that are not builds. */
export function checksIn(script) {
  return script
    .split('&&')
    .map((part) => part.trim())
    .filter((part) => part && !build.test(part));
}

/** Every distinct check in the packages' `pretypecheck` and `pretest` scripts. */
export function prebuiltChecks(root = '.') {
  const checks = new Map();
  for (const [name, { dir, manifest }] of workspacePackages(resolve(root))) {
    for (const hook of ['pretypecheck', 'pretest']) {
      for (const command of checksIn(manifest.scripts?.[hook] ?? '')) checks.set(`${dir} ${command}`, { name, dir, command });
    }
  }
  return [...checks.values()];
}

function main(args) {
  const root = resolve(args.find((arg) => !arg.startsWith('--')) ?? '.');
  for (const { name, dir, command } of prebuiltChecks(root)) {
    console.log(`${name}: ${command}`);
    if (args.includes('--list')) continue;
    const cwd = join(root, dir);
    const PATH = `${join(cwd, 'node_modules/.bin')}:${join(root, 'node_modules/.bin')}:${dirname(process.execPath)}:${process.env.PATH}`;
    const { status } = spawnSync('sh', ['-c', command], { cwd, env: { ...process.env, PATH }, stdio: 'inherit' });
    if (status !== 0) {
      console.error(`${name}: "${command}" failed (exit ${status ?? 'signal'})`);
      process.exitCode = 1;
    }
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main(process.argv.slice(2));
