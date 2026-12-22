#!/usr/bin/env node
/**
 * The design check of a pull request (#3945, Kevin 2026-12-22: "it doesn't look at all like the claude design i
 * approved"). CI runs it after comparing the screens the pull request touches with their designs:
 *
 * - a pull request that changes a screen's own files names the design's page in a `Design:` line, and the screen
 *   matches it at every size;
 * - one that only changes parts it shares with other screens may not make a screen differ in a new way;
 * - a screen that could not be captured fails, and so does a design whose live version is newer than the repository's.
 *
 * A difference is allowed only with Kevin's words, quoted from a comment of his:
 *   Design exception: <screen> "<his words>" https://github.com/…#issuecomment-123
 *
 * `gate` in apps/web/design-parity/screens.json holds the switch. "warn" comments, "block" fails. A pull request
 * opened before `since` is never blocked.
 *
 *   node scripts/design/gate.mjs --pr <pr.json> --base <sha> --reports <dir> --screens <json> --out <summary.md>
 */
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

import { behind, liveVersions } from './live.mjs';
import { maybePackPicture } from './public-copy.mjs';
import { ownPictures } from './ui-home.mjs';
import { allPages, designLines, lineOf, lineProblem } from './pages.mjs';

const EXCEPTION = /^[ \t>*-]*Design exception:[ \t]*([a-z0-9-]+)[ \t]+["“](.+)["”][ \t]+(https:\/\/github\.com\/\S+)/gm;

/** The exceptions a pull request claims: screen, words, link. */
export const exceptionsIn = (body) =>
  [...body.matchAll(EXCEPTION)].map(([, screen, words, url]) => ({ screen, words: words.trim(), url }));

const under = (path, places) =>
  places.some((place) => path === place || (place.endsWith('/') && path.startsWith(place)));
const isTest = (path) => /(?:^|\/)__tests__\/|\.(?:test|spec)\.[^/]+$/.test(path);

/** What differs in one report, as short names: "390x844 header". */
export function differences(report) {
  return report.frames.flatMap((frame) => {
    const names = Object.keys(frame.parts).filter((name) => !frame.parts[name].pass);
    if (!frame.image.pass) names.unshift('frame');
    return names.map((name) => `${frame.width}x${frame.height} ${name}`);
  });
}

function lineFailure(entry, lines, pages) {
  const design = entry.source.replace(/\/design\.json$/, '');
  const named = lines.filter((line) => line.path?.split('#')[0] === design);
  const page = pages.find((one) => one.path.split('#')[0] === design);
  const wanted = page ? `\`${lineOf(page)}\`` : `\`Design: ${entry.source} …\``;
  if (!named.length) return `the pull request doesn't name the design. Add ${wanted}`;
  const problem = named.map((line) => lineProblem(line, pages)).find(Boolean);
  return problem ? `its \`Design:\` line is wrong: ${problem}` : '';
}

/** Why one touched screen fails; an empty list when it passes. */
export function screenFailures({ screen, entry, report, changed, lines, pages, exceptions, batch }) {
  const own = changed.some((path) => under(path, [entry.source, ...(entry.own ?? [])]) && !isTest(path));
  const failures = [];
  /* A merge batch holds pull requests that each named their design already. */
  if (own && !batch) failures.push(lineFailure(entry, lines, pages));
  if (!report) return [...failures, 'no comparison was made'].filter(Boolean);
  const allowed = exceptions.some((one) => one.screen === screen && one.valid);
  const missed = report.errors.length ? report.errors : report.notDesigned.map((size) => `${size} was not compared`);
  failures.push(...missed.map((error) => `it could not be compared: ${error.split('\n')[0]}`));
  if (!report.frames.length && !missed.length) failures.push('it could not be compared');
  const differs = differences(report);
  const known = own ? [] : (entry.known ?? []);
  const fresh = differs.filter((name) => !known.includes(name));
  if (fresh.length && !allowed) failures.push(`it differs from its design: ${fresh.join(', ')}`);
  return failures.filter(Boolean);
}

/** Kevin's words must be in the comment they are said to come from. */
function verified(exception) {
  const id = /#(?:issuecomment-|discussion_r)(\d+)$/.exec(exception.url);
  const repo = /^https:\/\/github\.com\/([\w.-]+\/[\w.-]+)\//.exec(exception.url)?.[1];
  if (!id || !repo) return { ...exception, valid: false };
  const kind = exception.url.includes('#discussion_r') ? 'pulls' : 'issues';
  try {
    const query = ['api', `repos/${repo}/${kind}/comments/${id[1]}`];
    const comment = JSON.parse(execFileSync('gh', query, { encoding: 'utf8', timeout: 30_000 }));
    const plain = (text) => text.replace(/[\s>*_“”"‘’']+/g, ' ').toLowerCase();
    const valid = comment.author_association === 'OWNER' && plain(comment.body).includes(plain(exception.words).trim());
    return { ...exception, valid };
  } catch {
    return { ...exception, valid: false };
  }
}

/** Pictures the pull request adds to the design folders that may come straight from a bought pack. */
function packPictures(changed) {
  const own = ownPictures();
  return changed
    .filter((path) => /^(?:docs\/design|prototypes)\//.test(path) && !path.includes('/stills/') && existsSync(path))
    .filter((path) => maybePackPicture(readFileSync(path), own));
}

export function summary(results, late, { mode, old, pictures = [] }) {
  const bad = results.filter(({ failures }) => failures.length);
  const lines = ['<!-- design-check -->', '## Design check', ''];
  for (const { screen, entry, failures } of results) {
    lines.push(
      failures.length ? `- **${screen}** does not pass (\`${entry.source}\`)` : `- **${screen}** matches its design`,
    );
    lines.push(...failures.map((failure) => `  - ${failure}`));
  }
  for (const design of late)
    lines.push(`- **${design.title}** was published as ${design.live}, but the repository has ${design.version}`);
  for (const path of pictures)
    lines.push(
      `- \`${path}\` may be a single picture out of a bought pack. Use a grey box of the same size, or list it in \`prototypes/ui/own-pictures.json\` when it is ours or free to share`,
    );
  if (bad.length || late.length || pictures.length) {
    const why = old
      ? 'This pull request was opened before the check, so it is not blocked.'
      : 'For now this is a warning.';
    lines.push('', mode === 'block' && !old ? 'This blocks the merge.' : why);
    lines.push(
      'Copy the design ([how](/skills/gm-core/references/design-port.md)). The pictures are in the `app-design-parity` artifact.',
    );
  }
  return { text: `${lines.join('\n')}\n`, failed: bad.length + late.length + pictures.length > 0 };
}

function main() {
  const names = ['pr', 'base', 'reports', 'screens', 'out'];
  const { values } = parseArgs({ options: Object.fromEntries(names.map((name) => [name, { type: 'string' }])) });
  const inventory = JSON.parse(readFileSync('apps/web/design-parity/screens.json', 'utf8'));
  const pr = JSON.parse(readFileSync(values.pr, 'utf8'));
  const git = (...args) => execFileSync('git', args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  const base = git('merge-base', values.base, 'HEAD').trim();
  const changed = git('diff', '--name-only', '--no-renames', base, 'HEAD').split('\n').filter(Boolean);
  const body = pr.body ?? '';
  const context = {
    batch: pr.head.ref.startsWith('executor/core-batch/'),
    changed,
    lines: designLines(body),
    pages: allPages(),
    exceptions: exceptionsIn(body).map(verified),
  };
  const results = JSON.parse(values.screens).map(({ screen }) => {
    const file = join(values.reports, screen, 'parity.json');
    const report = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : null;
    const entry = inventory.screens[screen];
    return { screen, entry, failures: screenFailures({ screen, entry, report, ...context }) };
  });
  const touchesDesign = results.length || changed.some((path) => /^(?:prototypes\/ui|docs\/design)\//.test(path));
  const sources = JSON.parse(readFileSync('prototypes/ui/sources.json', 'utf8'));
  const late = touchesDesign ? behind(sources, liveVersions()) : [];
  const { mode, since } = inventory.gate;
  const old = Date.parse(pr.created_at) < Date.parse(since);
  const { text, failed } = summary(results, late, { mode, old, pictures: packPictures(changed) });
  writeFileSync(values.out, failed ? text : '');
  process.stdout.write(text);
  if (failed && mode === 'block' && !old) process.exitCode = 1;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main();
