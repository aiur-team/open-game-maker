#!/usr/bin/env node
import { spawn } from 'node:child_process';
import { appendFileSync, existsSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

// Runs every package's tests with the clock some days ahead (#5055), so a test that only holds until a date is found
// before that date stops every merge. Files keep their real times, so a test that compares a file's time with the clock
// is red under any shift. So each red file runs again one hour ahead, and only a test that is green there counts.
//   node scripts/clock-ahead.mjs <days> [--report <file>] [--only <pnpm filter>]...
// Needs libfaketime (`apt-get install faketime`) and a built workspace.

const ROOT = fileURLToPath(new URL('../', import.meta.url));
// eslint-disable-next-line no-control-regex -- terminal colours.
const COLOUR = /\u001b\[[0-9;]*m/gu;
const FAILED = /^(?<folder>[\w./-]+) test: .*?\bFAIL\s+(?:\|[^|]+\|\s+)?(?<file>\S+\.test\.\w+)(?: \[.*\])?(?: > (?<name>.*\S))?\s*$/u;

/**
 * The red tests in the output of `pnpm -r run test`. A file that did not load has no `name`. A package that failed
 * without naming a test (a crash, or a check that is not vitest) is listed with no `file` either, so it is never lost.
 */
export function failedTests(output) {
  const found = new Map();
  const add = (folder, file = '', name = '') => found.set(JSON.stringify([folder, file, name]), { folder, file, name });
  const lines = output.replace(COLOUR, '').split('\n');
  for (const line of lines) {
    const match = FAILED.exec(line)?.groups;
    if (match) add(match.folder, match.file, match.name);
  }
  const named = new Set([...found.values()].map(({ folder }) => folder));
  for (const line of lines) {
    const folder = /^(\S+) test: Failed$/u.exec(line)?.[1];
    if (folder && !named.has(folder)) add(folder);
  }
  return [...found.values()];
}

/**
 * Files whose tests see two clocks here, so they are red ahead without a date in them. Each was looked at once (#5055).
 * A date inside one of these goes unseen.
 */
export const TWO_CLOCKS = {
  'packages/asset-cards/test/index-refresh.test.ts': 'compares the real times of files with the clock',
  'services/api/test/game-conversation-claude-copy.test.ts': 'compares the real times of files with the clock',
  'services/api/test/builds/hook.test.ts': 'starts a program that has the real clock',
  'services/api/test/previews/previews.test.ts': 'starts a program that has the real clock',
  'services/api/test/qa/qa-purge-play-stats.test.ts': 'starts a program that has the real clock',
  'services/api/test/review-rounds/relay.test.ts': 'starts a program that has the real clock',
  'packages/gm-cli/test/instance-init.test.ts': 'downloads packages, and the certificates have run out by then',
  'packages/gm-cli/test/rendered-standalone.test.ts': 'downloads packages, and the certificates have run out by then',
};

/** The tests red ahead and not one hour ahead: only the date turns them. */
export function dateOnly(ahead, control) {
  const red = new Set(control.map((test) => JSON.stringify(test)));
  return ahead.filter((test) => !red.has(JSON.stringify(test)) && !(`${test.folder}/${test.file}` in TWO_CLOCKS));
}

const testLine = ({ folder, file, name }) =>
  file ? `${folder}/${file}${name && ` > ${name}`}` : `${folder} (its test command failed and named no test)`;

function clockEnvironment(offset) {
  const library = readdirSync('/usr/lib', { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && entry.name.endsWith('-linux-gnu'))
    .map((entry) => join('/usr/lib', entry.name, 'faketime/libfaketime.so.1'))
    .find((path) => existsSync(path));
  if (!library) throw new Error('libfaketime is missing: apt-get install faketime');
  // Timers keep the real clock, or every wait would end wrong.
  return { LD_PRELOAD: library, FAKETIME: `+${offset}`, FAKETIME_DONT_FAKE_MONOTONIC: '1', NO_FAKE_STAT: '1' };
}

async function run(args, env) {
  const child = spawn('pnpm', args, { cwd: ROOT, env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
  let output = '';
  for (const stream of [child.stdout, child.stderr]) {
    stream.setEncoding('utf8');
    stream.on('data', (text) => {
      output += text;
      process.stdout.write(text);
    });
  }
  const code = await new Promise((resolve, reject) => child.on('error', reject).on('close', resolve));
  return { code, output };
}

/** Which of these tests are red at this clock. A package that fails without naming a test counts as a whole. */
async function rerun(tests, offset) {
  const red = [];
  for (const folder of new Set(tests.map((test) => test.folder))) {
    const files = new Set(tests.filter((test) => test.folder === folder).map(({ file }) => file));
    const args = files.has('') ? ['run', 'test'] : ['exec', 'vitest', 'run', ...files];
    const { code, output } = await run(['--dir', folder, ...args], clockEnvironment(offset));
    const ended = code === 0 ? '' : `\n${folder} test: Failed`;
    red.push(...failedTests(output.replace(/^/gmu, `${folder} test: `) + ended));
  }
  return red;
}

async function main([days, ...rest]) {
  if (!/^\d+$/u.test(days ?? '')) throw new Error('usage: clock-ahead.mjs <days> [--report <file>] [--only <filter>]');
  const values = (flag) => rest.flatMap((arg, at) => (rest[at - 1] === flag ? [arg] : []));
  const filters = values('--only').length ? values('--only') : ['!ogm', '!@ogm/voice-host'];
  const ahead = await run(
    [
      ...['--config.enable-pre-post-scripts=false', '--workspace-concurrency=2', '--no-sort', '--no-bail'],
      ...['--aggregate-output', ...filters.flatMap((filter) => ['--filter', filter]), '-r', '--if-present', 'run', 'test'],
    ],
    clockEnvironment(`${days}d`),
  );
  const red = failedTests(ahead.output);
  if (ahead.code !== 0 && !red.length) throw new Error('The run ahead failed, and its output names no package.');
  const control = await rerun(red, '1h');
  const crashed = control.filter((test) => !test.file && !red.some((one) => one.folder === test.folder && !one.file));
  if (crashed.length) throw new Error(`The comparison run crashed in ${crashed.map(({ folder }) => folder).join(', ')}.`);
  /* Once more, so a test that was only slow or flaky in the long run is not blamed. */
  const blamed = dateOnly(red, control);
  const again = new Set((await rerun(blamed, `${days}d`)).map((test) => JSON.stringify(test)));
  const found = blamed.filter((test) => again.has(JSON.stringify(test)));
  const lines = found.length
    ? [`With the clock ${days} days ahead these tests fail, and one hour ahead they pass:`, '', ...found.map((test) => `- \`${testLine(test)}\``)]
    : [`With the clock ${days} days ahead no test fails because of the date.`];
  const skipped = [...new Set(red.map((test) => `${test.folder}/${test.file}`))].filter((file) => file in TWO_CLOCKS);
  if (skipped.length) lines.push('', 'Red for another reason, so not counted:', '');
  lines.push(...skipped.map((file) => `- \`${file}\`: ${TWO_CLOCKS[file]}`));
  const report = `${lines.join('\n')}\n`;
  console.log(report);
  for (const file of values('--report')) writeFileSync(file, report);
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, report);
  if (process.env.GITHUB_ACTIONS) for (const test of found) console.log(`::error::Breaks within ${days} days: ${testLine(test)}`);
  if (found.length) process.exitCode = 1;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) await main(process.argv.slice(2));
