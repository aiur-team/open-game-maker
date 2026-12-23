#!/usr/bin/env node
/**
 * Tickets name the exact pages they build (#3945). `.github/workflows/design-tickets.yml` runs this on every new or
 * changed issue, whoever filed it, and after every design change on main.
 *
 *   node scripts/design/ticket.mjs check <issue> [--apply]   fill in the Design: lines, or refuse the ticket
 *   node scripts/design/ticket.mjs follow [--apply]          point open tickets to the newer version of their pages
 *   node scripts/design/ticket.mjs body --title <t> --file <body.md>   print the body with its lines, before filing
 */
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

import { allPages, designLines, lineOf, lineProblem, matchPages } from './pages.mjs';

export const REFUSED = 'design:missing';
const LABELS = ['role:ui', 'area:ui', 'design:approved'];
const TITLE = /^(app page|screen):/i;

export const isScreenTicket = ({ title, labels }) =>
  labels.some((label) => LABELS.includes(label)) || TITLE.test(title);

/** What to do with a ticket: { body } to save, { refuse } to say, or nothing. */
export function review(ticket, pages) {
  if (!isScreenTicket(ticket)) return {};
  const designed = pages.filter((page) => page.designed);
  const lines = designLines(ticket.body);
  const none = lines.find((line) => line.none != null);
  const { sure, maybe } = matchPages(none ? { ...ticket, body: '' } : ticket, designed);
  if (none) {
    if (none.none.length < 8) return { refuse: '`Design: none` needs a reason.' };
    if (sure.length) return { refuse: `This screen has a design:\n\n${sure.map(lineOf).join('\n')}` };
    return {};
  }
  const problems = lines.map((line) => lineProblem(line, designed));
  if (lines.length && problems.every((problem) => !problem)) return {};
  /* A line that names its page but not the sizes and version is completed, not refused. */
  const named = lines.map((line) => designed.find((page) => page.path === line.path));
  if (lines.length && named.every(Boolean)) {
    const body = lines.reduce((text, line, at) => text.replace(line.raw, () => lineOf(named[at])), ticket.body);
    return { body };
  }
  const usable = sure.filter((page) => !lines.some((line) => line.path === page.path));
  if (!usable.length || usable.length > 20) {
    const why = problems.filter(Boolean).map((problem) => `- ${problem}`);
    const like = (usable.length ? usable : maybe).slice(0, 12).map((page) => `- ${lineOf(page)}`);
    if (like.length) why.push('', 'Is it one of these?', ...like);
    return { refuse: ['It names no page of an approved design.', ...why].join('\n') };
  }
  const rest = lines.reduce((text, line) => text.replace(line.raw, ''), ticket.body).trimEnd();
  return { body: `${rest}\n\n${usable.map(lineOf).join('\n')}\n` };
}

/** Lines that pin an older version of a page that still exists, with the line that replaces each. */
export function outdated(body, pages) {
  return designLines(body).flatMap((line) => {
    const page = pages.find((one) => one.path === line.path);
    if (!page || !line.version || line.version === page.version) return [];
    const sizes = line.sizes.filter((size) => page.sizes.includes(size));
    return [{ line, page, next: lineOf({ ...page, sizes: sizes.length ? sizes : page.sizes }) }];
  });
}

const gh = (...args) => execFileSync('gh', args, { encoding: 'utf8', timeout: 60_000, maxBuffer: 64 * 1024 * 1024 });
const FIELDS = 'number,title,body,labels';
const ticketFrom = (issue) => ({ ...issue, body: issue.body ?? '', labels: issue.labels.map((label) => label.name) });
const save = (number, body) =>
  execFileSync('gh', ['issue', 'edit', `${number}`, '--body-file', '-'], { input: body, timeout: 60_000 });
const say = (number, text) => gh('issue', 'comment', `${number}`, '--body', text);

const HOW = `Add one line per page and state, then this label goes away by itself. Find them with \`node scripts/design/pages.mjs <words>\`:

    Design: prototypes/ui/<screen>#<state> 390x844,1440x900 @<version>

A screen that nobody designed says \`Design: none, <reason>\`.`;

function check(number, apply) {
  const ticket = ticketFrom(JSON.parse(gh('issue', 'view', number, '--json', FIELDS)));
  const { body, refuse } = review(ticket, allPages());
  const refused = ticket.labels.includes(REFUSED);
  process.stdout.write(refuse ? `refused: ${refuse}\n` : body ? `${body}\n` : 'nothing to do\n');
  if (!apply) return Boolean(refuse);
  if (body) save(number, body);
  if (refuse && !refused) {
    gh(
      'label',
      'create',
      REFUSED,
      '--force',
      '--color',
      'B60205',
      '--description',
      'A screen ticket that names no designed page',
    );
    gh('issue', 'edit', number, '--add-label', REFUSED);
    say(number, `This ticket can't be built yet. ${refuse}\n\n${HOW}`);
  }
  if (!refuse && refused) gh('issue', 'edit', number, '--remove-label', REFUSED);
  return Boolean(refuse);
}

function changesIn(path) {
  const file = path.startsWith('prototypes/ui/') ? path.split('#')[0] : path;
  return execFileSync('git', ['log', '-3', '--no-merges', '--format=- %s (%h)', '--', file], {
    encoding: 'utf8',
  }).trim();
}

function follow(apply) {
  const pages = allPages();
  const issues = JSON.parse(gh('issue', 'list', '--state', 'open', '--limit', '1000', '--json', FIELDS)).map(
    ticketFrom,
  );
  for (const issue of issues) {
    const old = outdated(issue.body, pages);
    if (!old.length) continue;
    process.stdout.write(`#${issue.number}: ${old.map(({ next }) => next).join('; ')}\n`);
    if (!apply) continue;
    save(
      issue.number,
      old.reduce((body, { line, next }) => body.replace(line.raw, () => next), issue.body),
    );
    const notes = old.map(
      ({ line, page }) => `**${page.path}**: ${line.version} is now ${page.version}\n${changesIn(page.path)}`,
    );
    say(
      issue.number,
      `A newer version of this ticket's design is in the repository. The \`Design:\` lines now point to it.\n\n${notes.join('\n\n')}`,
    );
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const string = { type: 'string' };
  const options = {
    apply: { type: 'boolean' },
    title: string,
    file: string,
    label: { ...string, multiple: true, default: [] },
  };
  const { values, positionals } = parseArgs({ allowPositionals: true, options });
  const [command, number] = positionals;
  if (command === 'check' && number) process.exitCode = check(number, values.apply) && !values.apply ? 1 : 0;
  else if (command === 'follow') follow(values.apply);
  else if (command === 'body' && values.title && values.file) {
    const ticket = { title: values.title, body: readFileSync(values.file, 'utf8'), labels: values.label };
    const { body, refuse } = review(ticket, allPages());
    if (refuse) process.stderr.write(`refused: ${refuse}\n\n${HOW}\n`);
    else process.stdout.write(body ?? ticket.body);
    process.exitCode = refuse ? 1 : 0;
  } else {
    process.stderr.write(
      'usage: ticket.mjs check <issue> [--apply] | follow [--apply] | body --title <t> --file <f>\n',
    );
    process.exitCode = 2;
  }
}
