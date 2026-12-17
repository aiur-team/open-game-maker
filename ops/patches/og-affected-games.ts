#!/usr/bin/env node
// Select the affected game slugs from two Git trees. The first line is 1 for shared changes.
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const yaml = require('yaml');
const [repo, base, head] = process.argv.slice(2);
if (!repo || !base || !head) throw new Error('usage: og-affected-games.ts REPO BASE HEAD');
const git = (...args: string[]) => execFileSync('git', ['-C', repo, ...args], { encoding: 'utf8' });
const load = (rev: string, path: string) => yaml.parse(git('show', `${rev}:${path}`)) || {};
const paths = git('diff', '--no-renames', '--name-only', '-z', base, head).split('\0').filter(Boolean);
const games = new Set<string>();
let shared = paths.some((p) => p === 'tsconfig.base.json' || p.startsWith('packages/'));
for (const p of paths) {
  const match = /^games\/([^/]+)\//.exec(p);
  if (match) games.add(match[1]);
  const inventory = /^docs\/([a-z0-9][a-z0-9-]*)\/decisions\.json$/.exec(p);
  if (inventory) games.add(inventory[1]);
}
const changedOld = (old: Record<string, unknown>, next: Record<string, unknown>) =>
  Object.keys(old).some((k) => !(k in next) || JSON.stringify(old[k]) !== JSON.stringify(next[k]));
if (paths.includes('package.json')) {
  const old = JSON.parse(git('show', `${base}:package.json`));
  const next = JSON.parse(git('show', `${head}:package.json`));
  for (const key of [
    'scripts',
    'dependencies',
    'devDependencies',
    'optionalDependencies',
    'peerDependencies',
    'pnpm',
    'packageManager',
  ]) {
    if (JSON.stringify(old[key]) !== JSON.stringify(next[key])) shared = true;
  }
}
if (paths.includes('pnpm-workspace.yaml')) {
  const old = load(base, 'pnpm-workspace.yaml');
  const next = load(head, 'pnpm-workspace.yaml');
  const oldOverrides = old.overrides || {};
  const newOverrides = next.overrides || {};
  delete old.overrides;
  delete next.overrides;
  shared ||= JSON.stringify(old) !== JSON.stringify(next) || changedOld(oldOverrides, newOverrides);
}
if (paths.includes('pnpm-lock.yaml')) {
  const old = load(base, 'pnpm-lock.yaml');
  const next = load(head, 'pnpm-lock.yaml');
  shared ||= changedOld(old.overrides || {}, next.overrides || {});
  delete old.overrides;
  delete next.overrides;
  const oi = old.importers || {},
    ni = next.importers || {};
  for (const key of new Set([...Object.keys(oi), ...Object.keys(ni)])) {
    if (JSON.stringify(oi[key]) !== JSON.stringify(ni[key])) {
      const match = /^games\/([^/]+)$/.exec(key);
      if (match) games.add(match[1]);
      else shared = true;
    }
  }
  delete old.importers;
  delete next.importers;
  for (const key of ['packages', 'snapshots']) {
    shared ||= changedOld(old[key] || {}, next[key] || {});
    delete old[key];
    delete next[key];
  }
  shared ||= JSON.stringify(old) !== JSON.stringify(next);
}
if (paths.some((p) => p.startsWith('vendor/') && !p.startsWith('vendor/core/'))) shared = true;
if (paths.some((p) => p.startsWith('vendor/core/'))) {
  const status = git('diff', '--name-status', '--no-renames', base, head, '--', 'vendor/core/');
  if (
    status
      .trim()
      .split('\n')
      .some((line) => !line.startsWith('A\t'))
  )
    shared = true;
}
if (shared) {
  for (const path of git('ls-tree', '-r', '--name-only', '-z', head, '--', 'games/').split('\0')) {
    const match = /^games\/([^/]+)\/package\.json$/.exec(path);
    if (match) games.add(match[1]);
  }
}
console.log(shared ? '1' : '0');
for (const game of [...games].sort()) console.log(game);
