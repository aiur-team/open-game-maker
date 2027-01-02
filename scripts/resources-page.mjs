#!/usr/bin/env node
/**
 * Writes the lists of skills/gm-core/references/external-resources.md from resources.json beside it (#5196).
 * `--check` writes nothing and fails when the page is out of date or an entry can't be found by what it is for.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { argv, exit } from 'node:process';
import { fileURLToPath } from 'node:url';

const args = argv.slice(2);
const check = args.includes('--check');
const [folder = join(dirname(fileURLToPath(import.meta.url)), '../skills/gm-core/references')] = args.filter(
  (arg) => !arg.startsWith('--'),
);
const START = '<!-- Generated from resources.json by `node scripts/resources-page.mjs`: edit that file. -->\n\n';
const END = '## Merged from';
const USABLE = ['preferred', 'in-use', 'available', 'in-bake-off', 'deprioritized'];
const STATUSES = [...USABLE, 'reference-only', 'punted', 'rejected'];
const ENGINES = ['browser', 'godot', 'unity', 'unreal', 'gba'];
const STYLES = ['pixel', 'drawn', '3d'];

const { sections } = JSON.parse(readFileSync(join(folder, 'resources.json'), 'utf8'));
const roles = new Set(
  [...readFileSync(join(folder, 'roles.md'), 'utf8').matchAll(/^\| `(role:[a-z0-9-]+)` \|/gmu)].map(([, role]) => role),
);

function problemsOf(entry) {
  const problems = [];
  for (const field of ['name', 'line', 'licence', 'date']) if (!entry[field]) problems.push(`has no ${field}`);
  if (!STATUSES.includes(entry.status)) problems.push(`has the unknown status ${entry.status}`);
  if (USABLE.includes(entry.status)) {
    if (!entry.roles?.length) problems.push('can be used but has no role');
    if (!entry.words?.length) problems.push('can be used but has no words a game maker would say');
  }
  for (const role of entry.roles ?? []) if (!roles.has(role)) problems.push(`names ${role}, which is not in roles.md`);
  if (entry.engine && !ENGINES.includes(entry.engine)) problems.push(`has the unknown engine ${entry.engine}`);
  if (entry.style && !STYLES.includes(entry.style)) problems.push(`has the unknown style ${entry.style}`);
  return problems.map((problem) => `${entry.name ?? 'an entry without a name'} ${problem}`);
}

function lineOf({ name, link, line, licence, status, why, ranking, date, note }) {
  const shown = link ? `[${name}](${link})` : name;
  const parts = [line, licence, `**${status}${why ? ` (${why})` : ''}**`, ranking && `ranking **${ranking}**`, date, note];
  return `- ${shown} — ${parts.filter(Boolean).join(' · ')}`;
}

const entries = sections.flatMap((section) => section.entries);
const names = entries.map(({ name }) => name);
const problems = [
  ...entries.flatMap(problemsOf),
  ...names.filter((name, at) => names.indexOf(name) !== at).map((name) => `${name} is listed twice`),
];
const page = join(folder, 'external-resources.md');
const before = readFileSync(page, 'utf8');
const [start, end] = [before.indexOf(START), before.indexOf(END)];
if (start < 0 || end < start) problems.push('external-resources.md lost the marks around its generated lists');
const lists = sections.map(({ name, entries: own }) => `## ${name} (${own.length})\n\n${own.map(lineOf).join('\n')}\n\n`);
const after = before.slice(0, start) + START + lists.join('') + before.slice(end);
if (check && after !== before)
  problems.push('external-resources.md is out of date: node scripts/resources-page.mjs');

if (problems.length > 0) {
  for (const problem of problems) console.error(problem);
  exit(1);
}
if (!check) writeFileSync(page, after);
