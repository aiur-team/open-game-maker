// Which browser suites a change can affect (#2220, #3027). A suite is a set of workspace packages with a
// `test:browser` script; it is affected when a changed path lies in one of its packages, in a workspace package one of
// them depends on, or in a shared input. Derived from the workspace so a new suite member or dependency is covered
// without editing ci.yml.
//
//   node browser-suites.mjs paths [root]                      every browser input path, one per line
//   node browser-suites.mjs matrix <shards.json> [root] < changed-files
//                                                             {"include":[...shards of affected suites]}, skipped
//                                                             shard names on stderr; `--all` selects every shard
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

// Inputs of every suite: the web system tests and gm-cli publish tests start the API from source, scripts/test is
// their shared setup, and the lockfile, workspace, root configs and vendored code reach every package.
export const sharedPaths = [
  'services/api/',
  'scripts/test/',
  'third_party/',
  'pnpm-lock.yaml',
  'pnpm-workspace.yaml',
  'package.json',
  '.npmrc',
  'tsconfig.base.json',
  'vitest.config.ts',
  'vitest.workspace.ts',
  '.github/workflows/',
  '.github/scripts/',
  '.github/browser-shards.json',
];

// Packages with their own browser suite; every other `test:browser` package is in `packages`.
export const namedSuites = { web: '@ogm/web', 'gm-cli': '@ogm/gm-cli' };

function workspaceDirs(root) {
  const yaml = readFileSync(join(root, 'pnpm-workspace.yaml'), 'utf8');
  const block = yaml.match(/^packages:\n((?:[ \t]+.*\n?)*)/m)?.[1] ?? '';
  const globs = [...block.matchAll(/^\s+-\s+['"]?([^'"\s]+)['"]?/gm)].map((match) => match[1]);
  const dirs = [];
  for (const glob of globs) {
    if (!glob.endsWith('/*') || glob.slice(0, -2).includes('*')) {
      throw new Error(`unsupported workspace glob: ${glob}`);
    }
    const parent = glob.slice(0, -2);
    if (!existsSync(join(root, parent))) continue;
    for (const entry of readdirSync(join(root, parent), { withFileTypes: true })) {
      if (entry.isDirectory() && existsSync(join(root, parent, entry.name, 'package.json'))) {
        dirs.push(`${parent}/${entry.name}`);
      }
    }
  }
  return dirs;
}

export function workspacePackages(root) {
  const packages = new Map();
  for (const dir of workspaceDirs(root)) {
    const manifest = JSON.parse(readFileSync(join(root, dir, 'package.json'), 'utf8'));
    if (manifest.name) packages.set(manifest.name, { dir, manifest });
  }
  return packages;
}

// suite name -> sorted package directories (with trailing slash) whose change affects it.
export function suiteDirs(root = '.') {
  const packages = workspacePackages(resolve(root));
  const closure = (names) => {
    const selected = new Set();
    const include = (name) => {
      if (selected.has(name)) return;
      selected.add(name);
      const { manifest } = packages.get(name);
      const deps = { ...manifest.dependencies, ...manifest.devDependencies, ...manifest.peerDependencies };
      for (const dep of Object.keys(deps)) {
        if (packages.has(dep)) include(dep);
      }
    };
    names.forEach(include);
    return [...selected].map((name) => `${packages.get(name).dir}/`).sort();
  };
  const browser = [...packages].filter(([, { manifest }]) => manifest.scripts?.['test:browser']).map(([name]) => name);
  const named = new Set(Object.values(namedSuites));
  const suites = {};
  for (const [suite, name] of Object.entries(namedSuites)) {
    if (!packages.has(name)) throw new Error(`browser suite ${suite}: no workspace package ${name}`);
    suites[suite] = closure([name]);
  }
  suites.packages = closure(browser.filter((name) => !named.has(name)));
  return suites;
}

const matches = (file, path) => (path.endsWith('/') ? file.startsWith(path) : file === path);

// The suites a list of changed files affects.
export function affectedSuites(changed, suites) {
  if (changed.some((file) => sharedPaths.some((path) => matches(file, path)))) return Object.keys(suites);
  return Object.keys(suites).filter((suite) => changed.some((file) => suites[suite].some((dir) => matches(file, dir))));
}

function main([mode, ...args]) {
  if (mode === 'paths') {
    const all = new Set(Object.values(suiteDirs(args[0] ?? '.')).flat());
    process.stdout.write([...[...all].sort(), ...sharedPaths].join('\n') + '\n');
    return;
  }
  if (mode === 'matrix') {
    const all = args.includes('--all');
    const [shardsFile, root = '.'] = args.filter((arg) => arg !== '--all');
    const shards = JSON.parse(readFileSync(shardsFile, 'utf8'));
    const suites = suiteDirs(root);
    for (const shard of shards) {
      if (!suites[shard.suite]) throw new Error(`shard ${shard.shard}: unknown suite ${shard.suite}`);
    }
    const changed = all ? [] : readFileSync(0, 'utf8').split('\n').filter(Boolean);
    const affected = new Set(all ? Object.keys(suites) : affectedSuites(changed, suites));
    const include = shards.filter((shard) => affected.has(shard.suite));
    const skipped = shards.filter((shard) => !affected.has(shard.suite)).map((shard) => shard.shard);
    process.stderr.write(`browser shards skipped: ${skipped.length ? skipped.join(', ') : 'none'}\n`);
    process.stdout.write(JSON.stringify({ include }) + '\n');
    return;
  }
  throw new Error('usage: browser-suites.mjs paths [root] | matrix <shards.json> [root] [--all] < changed-files');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main(process.argv.slice(2));
