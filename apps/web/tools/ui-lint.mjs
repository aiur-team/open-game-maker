#!/usr/bin/env node
/*
 * UI library gate (core #2424). Fails when the app, site or game host overlay gains a style the UI library should own:
 * a raw colour, a box-shadow or backdrop-filter recipe, or a raw button/input/select/dialog/progress/tab/toast element
 * (the markup patterns of ui-audit.mjs). Only the shared Glass components and the token files are
 * exempt. Violations that predate the gate are counted per file in ui-lint-baseline.json; a file may not exceed its
 * count, and the baseline may only shrink.
 *
 *   node apps/web/tools/ui-lint.mjs                  check against the baseline (CI)
 *   node apps/web/tools/ui-lint.mjs --base <ref>     also refuse a baseline that grew since <ref>
 *   --baseline-since <ref>                          also compare first-parent baselines from <ref> (empty: all)
 *   node apps/web/tools/ui-lint.mjs --update         lower the baseline to the current counts (never raises one)
 *   node apps/web/tools/ui-lint.mjs --card <ref>     JSON for a review card: library components and violations on
 *                                                    lines changed since the merge base with <ref>
 *   --root <dir>                                     lint another checkout (tests)
 */
import { spawnSync } from 'node:child_process';
import console from 'node:console';
import { existsSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

import { LIBRARY, LIBRARY_DIRECTORIES, OWN } from './ui-audit.mjs';

export const BASELINE = 'apps/web/tools/ui-lint-baseline.json';

export const SURFACES = [
  { root: 'apps/web/src', ext: /\.(tsx|css)$/ },
  { root: 'apps/site/src', ext: /\.(ts|css)$/ },
  { root: 'packages/host/src', ext: /\.(ts|css)$/ },
];

/* The library and the token files are the only places these styles may live. */
export const ALLOWED = [
  ...LIBRARY_DIRECTORIES,
  'apps/web/src/glass-tokens.css',
  'apps/web/src/glass-board-tokens.css',
  'apps/web/src/glass-edge-tokens.css',
  'apps/web/src/tokens.css',
];

const RULES = [
  ['raw-colour', /#[0-9a-fA-F]{3,8}\b|\b(?:rgba?|hsla?|oklch|oklab|lab|lch)\(\s*[\d.]/g],
  ['box-shadow', /(?:box-shadow\s*:|boxShadow\s*:\s*['"`])(?!\s*(?:none|var\(|inherit|initial|unset)\b)/g],
  ['backdrop-filter', /(?:backdrop-filter\s*:|backdropFilter\s*:\s*['"`])(?!\s*none\b)/g],
  /* A Play or Resume button shows the play triangle (GlassPlayButton, GlassPlayIcon), never the word; the word is its aria-label.
   * Matches a JSX text line that is only the word, <tag>Play</tag>, and a label="Play" prop. */
  ['play-word', /^\s*(?:Play|Resume)\s*$|>\s*(?:Play|Resume)\s*<|(?<![-\w])label=["'](?:Play|Resume)["']/g],
];

const MESSAGES = {
  'raw-colour': 'raw colour: use a token (var(--…)) or a library component',
  'box-shadow': 'box-shadow recipe: glass depth comes from the library',
  'backdrop-filter': 'backdrop-filter recipe: glass blur comes from the library',
  'play-word':
    'Play or Resume as a visible word: show the play triangle (GlassPlayButton) and keep the word as aria-label',
};

const libraryNames = Object.values(LIBRARY).flat();
const libraryPattern = new RegExp(`<(${libraryNames.join('|')})\\b`, 'g');

function walk(dir) {
  if (!existsSync(dir)) return [];
  const files = [];
  for (const name of readdirSync(dir)) {
    if (name === 'node_modules' || name === 'dist') continue;
    const path = join(dir, name);
    if (statSync(path).isDirectory()) files.push(...walk(path));
    else files.push(path);
  }
  return files;
}

/** Files the gate reads, repo-relative. */
export function lintedFiles(root) {
  return SURFACES.flatMap(({ root: surface, ext }) =>
    walk(join(root, surface))
      .map((path) => relative(root, path).split('\\').join('/'))
      .filter((file) => ext.test(file))
      .filter((file) => !/\.(test|spec)\.|\/test\/|\.d\.ts$/.test(file))
      .filter((file) => !ALLOWED.some((allowed) => file.startsWith(allowed))),
  ).sort();
}

/* Comments name tickets (`core #1592`), which read as hex colours; a comment styles nothing. */
function withoutComments(text) {
  if (/^\s*(?:\*|\/\*)/.test(text) && !text.includes('*/')) return '';
  return text.replace(/\/\*.*?\*\//g, '').replace(/(^|[^:'"`\\])\/\/.*$/, '$1');
}

/** Violations on one line of `file`: [{ rule, count }]. */
export function lineViolations(file, line) {
  const text = withoutComments(line);
  const found = [];
  for (const [rule, pattern] of RULES) {
    const count = [...text.matchAll(pattern)].length;
    if (count) found.push({ rule, count });
  }
  if (!file.endsWith('.css')) {
    const own = OWN.find(([, pattern]) => pattern.test(text));
    if (own) found.push({ rule: `own-${own[0].replace(/[^a-z]+/g, '-')}`, count: 1 });
  }
  return found;
}

/** Every violation in the tree: [{ file, line, rule, count }]. */
export function scan(root) {
  const findings = [];
  for (const file of lintedFiles(root)) {
    readFileSync(join(root, file), 'utf8')
      .split('\n')
      .forEach((text, index) => {
        for (const { rule, count } of lineViolations(file, text)) findings.push({ file, line: index + 1, rule, count });
      });
  }
  return findings;
}

/** { file: { rule: count } }, keys sorted so the baseline diffs cleanly. */
export function tally(findings) {
  const counts = {};
  for (const { file, rule, count } of findings) {
    counts[file] ??= {};
    counts[file][rule] = (counts[file][rule] ?? 0) + count;
  }
  return Object.fromEntries(
    Object.keys(counts)
      .sort()
      .map((file) => [file, Object.fromEntries(Object.entries(counts[file]).sort(([a], [b]) => a.localeCompare(b)))]),
  );
}

/** Entries of `next` that exceed `previous`: [{ file, rule, was, now }]. */
export function growth(previous, next) {
  const grown = [];
  for (const [file, rules] of Object.entries(next)) {
    for (const [rule, now] of Object.entries(rules)) {
      const was = previous[file]?.[rule] ?? 0;
      if (now > was) grown.push({ file, rule, was, now });
    }
  }
  return grown;
}

/** The baseline lowered to `current`; an entry only ever falls. */
export function lowered(baseline, current) {
  const next = {};
  for (const [file, rules] of Object.entries(baseline)) {
    for (const [rule, was] of Object.entries(rules)) {
      const now = Math.min(was, current[file]?.[rule] ?? 0);
      if (now > 0) (next[file] ??= {})[rule] = now;
    }
  }
  return next;
}

function git(root, args) {
  const result = spawnSync('git', args, { cwd: root, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  return result.status === 0 ? result.stdout : undefined;
}

/** Line numbers changed in the working tree since the merge base with `ref`, per file. */
export function changedLines(root, ref) {
  const base = git(root, ['merge-base', ref, 'HEAD'])?.trim();
  if (!base) throw new Error(`cannot find the merge base with ${ref}`);
  const diff =
    git(root, [
      'diff',
      '-U0',
      '--no-color',
      '--src-prefix=a/',
      '--dst-prefix=b/',
      base,
      '--',
      ...SURFACES.map((s) => s.root),
    ]) ?? '';
  const lines = new Map();
  let file;
  for (const text of diff.split('\n')) {
    if (text.startsWith('+++ ')) file = text.startsWith('+++ b/') ? text.slice(6) : undefined;
    const hunk = /^@@ -\S+ \+(\d+)(?:,(\d+))? @@/.exec(text);
    if (file && hunk) {
      const start = Number(hunk[1]);
      const length = hunk[2] === undefined ? 1 : Number(hunk[2]);
      const set = lines.get(file) ?? new Set();
      for (let line = start; line < start + length; line += 1) set.add(line);
      lines.set(file, set);
    }
  }
  return lines;
}

/** Review-card summary: library components used and violations on changed lines. */
export function card(root, ref) {
  const changed = changedLines(root, ref);
  const linted = new Set(lintedFiles(root));
  const components = new Set();
  const outside = [];
  for (const [file, lines] of changed) {
    if (!SURFACES.some((s) => file.startsWith(`${s.root}/`)) || !existsSync(join(root, file))) continue;
    const text = readFileSync(join(root, file), 'utf8').split('\n');
    for (const line of lines) {
      const source = text[line - 1] ?? '';
      for (const match of source.matchAll(libraryPattern)) components.add(match[1]);
      if (!linted.has(file)) continue;
      for (const { rule } of lineViolations(file, source)) outside.push({ file, line, rule });
    }
  }
  return { components: [...components].sort(), outside_library: outside };
}

function readJson(text) {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

function main(argv) {
  const option = (name) => {
    const index = argv.indexOf(name);
    return index === -1 ? undefined : argv[index + 1];
  };
  const root = option('--root') ?? join(dirname(fileURLToPath(import.meta.url)), '../../..');

  if (argv.includes('--card')) {
    console.log(JSON.stringify(card(root, option('--card') ?? 'origin/main'), null, 1));
    return 0;
  }

  const findings = scan(root);
  const current = tally(findings);
  const baselinePath = join(root, BASELINE);
  const baseline = existsSync(baselinePath) ? readJson(readFileSync(baselinePath, 'utf8')) : undefined;
  if (!baseline) {
    console.error(`ui-lint: ${BASELINE} is missing or not JSON`);
    return 1;
  }

  if (argv.includes('--update')) {
    writeFileSync(baselinePath, `${JSON.stringify(lowered(baseline, current), null, 2)}\n`);
    const over = growth(baseline, current);
    console.log(`ui-lint: wrote ${BASELINE}${over.length ? `; ${over.length} entries are over it (fix them)` : ''}`);
    return over.length ? 1 : 0;
  }

  let failed = false;
  const bases = new Set([option('--base')]);
  const since = option('--baseline-since');
  if (since !== undefined) {
    const range = since ? `${since}..HEAD` : 'HEAD';
    const revisions = git(root, ['log', '--first-parent', '--format=%H', range, '--', BASELINE]);
    if (revisions === undefined) {
      console.error(`ui-lint: cannot read baseline history for ${range}`);
      return 1;
    }
    bases.add(since);
    for (const revision of revisions.trim().split('\n')) bases.add(revision);
  }
  for (const base of bases) {
    if (!base || /^0+$/.test(base)) continue;
    const previous = readJson(git(root, ['show', `${base}:${BASELINE}`]) ?? '');
    if (previous) {
      for (const { file, rule, was, now } of growth(previous, baseline)) {
        console.error(`ui-lint: the baseline may only shrink: ${file} ${rule} ${was} → ${now}`);
        failed = true;
      }
    }
  }

  const over = growth(baseline, current);
  for (const { file, rule, was, now } of over) {
    const lines = findings.filter((f) => f.file === file && f.rule === rule).map((f) => f.line);
    const what = MESSAGES[rule] ?? `raw ${rule.slice(4).replace(/-/g, ' ')}: use the library component`;
    console.error(`${file}: ${what} (${now}, allowed ${was}; lines ${lines.join(', ')})`);
  }
  if (over.length) {
    console.error(
      '\nui-lint: build UI from the library (docs/design/ui-library.md, catalogue /settings/tools/ui). A missing component or ' +
        'variant is added to apps/web/src/components/glass with a catalogue entry in the same PR.',
    );
    failed = true;
  }
  const shrinkable = growth(current, baseline).length;
  if (!failed && shrinkable) {
    console.log(`ui-lint: ok; ${shrinkable} baseline entries can shrink (node apps/web/tools/ui-lint.mjs --update)`);
  } else if (!failed) {
    console.log('ui-lint: ok');
  }
  return failed ? 1 : 0;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) process.exit(main(process.argv.slice(2)));
