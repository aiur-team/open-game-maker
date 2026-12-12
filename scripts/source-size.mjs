/**
 * Core source size gate. Run from the checkout with `node scripts/source-size.mjs`.
 * File lines include comments and blanks. Function and component lines count their full syntax span.
 * Counts file lines in first-party source. Counts functions and components in JS and TS.
 * Pass --base <ref> to enforce the baseline and source ceilings from a trusted base as well.
 * On main, --baseline-since <ref> also checks intervening first-parent revisions (empty: since rollout).
 * --snapshot prints the current offenders for baseline maintenance. Baseline entries can only shrink.
 */
import { execFileSync } from 'node:child_process';
import { lstatSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';

import { isSourceFile, limits, measureSource } from './source-size-metrics.mjs';

const baselinePath = 'scripts/source-size-baseline.json';
const { values } = parseArgs({
  options: {
    base: { type: 'string', multiple: true, default: [] },
    'baseline-since': { type: 'string' },
    snapshot: { type: 'boolean' },
  },
});

function git(...args) {
  return execFileSync('git', args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
}

// Use name and lexical scope instead of source line numbers. Repeated names, including anonymous
// callbacks, get separate ceilings ordered by descending size so ordinary moves do not break them.
function oversizedSpans({ spans }) {
  const groups = new Map();
  for (const span of spans) {
    if (span.lines <= limits[span.kind]) continue;
    const key = `${span.kind} ${span.name}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(span);
  }
  return [...groups]
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .map(([key, items]) => [key, items.sort((a, b) => b.lines - a.lines)]);
}

function snapshotEntry(metrics) {
  const spans = Object.fromEntries(
    oversizedSpans(metrics).map(([key, group]) => [key, group.map(({ lines }) => lines)]),
  );
  if (metrics.lines > limits.file || Object.keys(spans).length) return { lines: metrics.lines, spans };
}

function report(message) {
  console.error(`source-size: ${message}`);
  process.exitCode = 1;
}

function checkFile(path, metrics, ...allowances) {
  const permittedLines = Math.min(...allowances.map((allowance) => allowance?.lines ?? limits.file));
  if (metrics.lines > permittedLines) {
    report(`${path} has ${metrics.lines} lines (maximum ${permittedLines})`);
  }
  for (const [key, spans] of oversizedSpans(metrics)) {
    for (const [index, { kind, lines, start }] of spans.entries()) {
      const permittedSpan = Math.min(...allowances.map((allowance) => allowance?.spans[key]?.[index] ?? limits[kind]));
      if (lines > permittedSpan) report(`${path}:${start} ${key} has ${lines} lines (maximum ${permittedSpan})`);
    }
  }
}

function checkBaseline(base, baseline) {
  for (const [path, allowance] of Object.entries(baseline)) {
    const previous = base[path];
    if (!previous || allowance.lines > previous.lines) report(`${path} increases the file baseline`);
    for (const [key, sizes] of Object.entries(allowance.spans)) {
      if (sizes.some((size, index) => size > (previous?.spans[key]?.[index] ?? 0))) {
        report(`${path} increases the baseline for ${key}`);
      }
    }
  }
}

function readBaseline(json) {
  const baseline = JSON.parse(json);
  const isRecord = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
  const isSize = (value) => Number.isSafeInteger(value) && value > 0;
  if (!isRecord(baseline)) throw new Error(`Expected an object in ${baselinePath}`);
  for (const [path, entry] of Object.entries(baseline)) {
    if (!isRecord(entry) || !isSize(entry.lines) || !isRecord(entry.spans)) {
      throw new Error(`Invalid baseline entry for ${path}`);
    }
    for (const sizes of Object.values(entry.spans)) {
      if (!Array.isArray(sizes) || sizes.length === 0 || !sizes.every(isSize)) {
        throw new Error(`Invalid baseline spans for ${path}`);
      }
    }
  }
  return baseline;
}

function resolveCommit(ref) {
  return git('rev-parse', '--verify', '--end-of-options', `${ref}^{commit}`).trim();
}

function historyBases(since) {
  const start = since && resolveCommit(since);
  const revisions = git('rev-list', '--first-parent', start ? `${start}..HEAD` : 'HEAD')
    .trim()
    .split('\n');
  const ancestors = revisions.slice(1);
  if (start && revisions[0]) ancestors.push(start);
  // Include the pre-rollout tree once to validate the initial baseline, then stop.
  const beforeRollout = ancestors.findIndex((base) => !git('ls-tree', base, '--', baselinePath));
  return beforeRollout < 0 ? ancestors : ancestors.slice(0, beforeRollout + 1);
}

function baseAllowances(base, baseline, current) {
  const basePaths = new Set(git('ls-tree', '-r', '--name-only', '-z', base).split('\0'));
  const changed = new Set(git('diff', '--no-renames', '--name-only', '-z', base, '--').split('\0'));
  const previous = basePaths.has(baselinePath) ? readBaseline(git('show', `${base}:${baselinePath}`)) : undefined;
  const beforeByPath = new Map();
  // On the initial rollout, establish the baseline from the base tree itself.
  if (!previous) {
    const initial = {};
    for (const path of Object.keys(baseline)) {
      if (!basePaths.has(path)) continue;
      const metrics = changed.has(path) ? measureSource(path, git('show', `${base}:${path}`)) : current.get(path);
      const allowance = metrics && snapshotEntry(metrics);
      if (allowance) initial[path] = allowance;
    }
    checkBaseline(initial, baseline);
    return beforeByPath;
  }

  checkBaseline(previous, baseline);
  for (const path of Object.keys(previous)) {
    if (!current.has(path) || (!changed.has(path) && basePaths.has(path))) continue;
    if (!basePaths.has(path)) {
      beforeByPath.set(path, undefined);
      continue;
    }
    const metrics = measureSource(path, git('show', `${base}:${path}`));
    beforeByPath.set(path, snapshotEntry(metrics) ?? { lines: metrics.lines, spans: {} });
  }
  return beforeByPath;
}

const root = git('rev-parse', '--show-toplevel').trimEnd();
process.chdir(root);
const paths = new Set(git('ls-files', '-z', '--cached', '--others', '--exclude-standard').split('\0').sort());
const current = new Map();
for (const path of paths) {
  if (!isSourceFile(path) || !lstatSync(path, { throwIfNoEntry: false })?.isFile()) continue;
  current.set(path, measureSource(path, readFileSync(path, 'utf8')));
}

if (values.snapshot) {
  const snapshot = {};
  for (const [path, metrics] of current) {
    const entry = snapshotEntry(metrics);
    if (entry) snapshot[path] = entry;
  }
  console.log(JSON.stringify(snapshot, null, 2));
} else {
  const baseline = readBaseline(readFileSync(join(root, baselinePath), 'utf8'));
  const bases = new Set(values.base.map(resolveCommit));
  if (values['baseline-since'] !== undefined) {
    for (const base of historyBases(values['baseline-since'])) bases.add(base);
  }
  const previous = [...bases].map((base) => baseAllowances(base, baseline, current));
  for (const [path, metrics] of current) {
    const allowances = [baseline[path]];
    for (const byPath of previous) {
      if (byPath.has(path)) allowances.push(byPath.get(path));
    }
    checkFile(path, metrics, ...allowances);
  }

  if (!process.exitCode) console.log(`source-size: passed (${current.size} files)`);
}
