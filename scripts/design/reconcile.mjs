#!/usr/bin/env node
/**
 * Compares every design in prototypes/ui/sources.json with its live artifact, fetches what is newer, and reports the
 * live versions to CI (#3945). Runs on the host from `ogm-design-sync.timer`, because reading an artifact needs a
 * Claude login. A small background session only makes the tool calls; the publish hook does the work with the answers.
 */
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import process from 'node:process';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

import { fileAt, git, land, startPoint } from './land.mjs';
import { LIVE_BRANCH, behind } from './live.mjs';
import { sourcesAt, stateDir } from './published.mjs';

const HERE = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const ROOT = process.env.OGM_DESIGN_ROOT ?? HERE;
const STATE = stateDir(ROOT);
const LIVE = join(STATE, 'live.json');
const pendingOf = (slug) => join(STATE, 'pending', `${slug}.json`);
const TOOLS = ['list_artifacts', 'list_files', 'read_file', 'read_artifact'].map(
  (name) => `mcp__claude-artifacts__${name}`,
);
const PARENT = /^(CLAUDECODE|CLAUDE_PID|CLAUDE_CODE_(SESSION|CHILD|MESSAGING).*)$/;

/** Runs one background session until `done()`, at most `minutes`. It can only read artifacts. */
async function session(prompt, done, minutes) {
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !PARENT.test(name)));
  env.CLAUDE_CODE_ENTRYPOINT = 'cli';
  const args = ['--bg', '--name', 'ogm-design-sync', prompt, '--model', 'haiku', '--setting-sources', 'project'];
  /* A background session doesn't inherit this environment; a test run hands over its own repository this way. */
  const { OGM_DESIGN_ROOT, PATH } = process.env;
  if (OGM_DESIGN_ROOT) args.push('--settings', JSON.stringify({ env: { OGM_DESIGN_ROOT, PATH } }));
  args.push('--permission-mode', 'dontAsk', '--allowedTools', 'ToolSearch', ...TOOLS);
  let id;
  /* The program is missing for some seconds while it updates itself. */
  for (let attempt = 1; !id; attempt += 1) {
    const started = spawnSync('claude', args, { cwd: HERE, env, encoding: 'utf8', timeout: 90_000 });
    id = /backgrounded\s+\S+\s+([0-9a-f]+)/.exec(started.stdout ?? '')?.[1];
    if (id) break;
    if (attempt === 4) throw new Error(`no session started: ${started.error ?? (started.stderr || started.stdout)}`);
    await sleep(20_000);
  }
  try {
    for (let waited = 0; waited < minutes * 60; waited += 5) {
      if (done()) return true;
      await sleep(5000);
    }
    return done();
  } finally {
    spawnSync('claude', ['stop', id], { env, timeout: 30_000 });
  }
}

function report(designs) {
  const body = `${JSON.stringify({ at: new Date().toISOString(), designs }, null, 2)}\n`;
  const blob = git(ROOT, ['hash-object', '-w', '--stdin'], { input: body }).trim();
  const tree = git(ROOT, ['mktree'], { input: `100644 blob ${blob}\tlive.json\n` }).trim();
  const commit = git(ROOT, ['commit-tree', tree, '-m', 'Live versions of the published designs']).trim();
  git(ROOT, ['push', '-q', '--force', 'origin', `${commit}:refs/heads/${LIVE_BRANCH}`]);
}

/** Takes over the newest export of the app's components (.github/workflows/design-kit.yml). */
function landKit() {
  const kit = 'prototypes/ui/_kit';
  try {
    git(ROOT, ['fetch', '-q', 'origin', '+refs/heads/design/kit:refs/remotes/origin/design/kit']);
  } catch {
    return; /* nothing exported yet */
  }
  const list = (commit) =>
    git(ROOT, ['ls-tree', '-r', '--name-only', commit, '--', `${kit}/`])
      .split('\n')
      .filter(Boolean);
  const names = list('origin/design/kit');
  const build = (commit) =>
    new Map([
      ...list(commit)
        .filter((path) => !names.includes(path))
        .map((path) => [path, null]),
      ...names.map((path) => [path, fileAt(ROOT, 'origin/design/kit', path)]),
    ]);
  const message = "Refresh the design kit from the app's components\n\nRefs #3945\n";
  const { url } = land(ROOT, { build, message, title: 'Published designs' });
  if (url) process.stdout.write(`DESIGN kit refreshed: ${url}\n`);
}

async function main() {
  execFileSync('node', [join(HERE, 'scripts/design/publish-hook.mjs'), 'retry'], { stdio: 'inherit' });
  landKit();
  rmSync(LIVE, { force: true });
  const listed = await session(
    'Call the tool mcp__claude-artifacts__list_artifacts once with limit 500 (load it with ToolSearch first). Then stop. Do nothing else.',
    () => existsSync(LIVE),
    4,
  );
  if (!listed) throw new Error('the session returned no list of artifacts');
  const live = JSON.parse(readFileSync(LIVE, 'utf8'));
  const sources = sourcesAt(ROOT, startPoint(ROOT));
  report(
    Object.fromEntries(
      Object.keys(sources)
        .filter((slug) => live[slug])
        .map((slug) => [slug, live[slug].version]),
    ),
  );
  for (const slug of Object.keys(sources))
    if (sources[slug].design !== false && !live[slug])
      process.stdout.write(`DESIGN gone or not ours: ${sources[slug].title}\n`);
  for (const { slug, title, live: version } of behind(
    sources,
    Object.fromEntries(Object.entries(live).map(([k, v]) => [k, v.version])),
  )) {
    const pending = { slug, version, title, url: sources[slug].url, changed: [], need: 'list' };
    mkdirSync(dirname(pendingOf(slug)), { recursive: true });
    writeFileSync(pendingOf(slug), JSON.stringify(pending));
    const steps = `Call mcp__claude-artifacts__list_files for the artifact ${slug} (load the tools with ToolSearch first: list_files, read_file, read_artifact). A hook then answers with the files to read: call read_file with those paths, again until the hook says the design is in the repository. Don't open the saved files and do nothing else.`;
    await session(steps, () => !existsSync(pendingOf(slug)), 15);
    const landed = sourcesAt(ROOT, startPoint(ROOT))[slug].version === version;
    process.stdout.write(`DESIGN ${landed ? 'fetched' : 'NOT fetched'}: ${title}, version ${version}\n`);
    if (!landed) process.exitCode = 1;
  }
  for (const { title, both = {} } of Object.values(sourcesAt(ROOT, startPoint(ROOT))))
    for (const path of Object.keys(both)) process.stdout.write(`DESIGN changed on both sides: ${title}, ${path}\n`);
}

await main();
