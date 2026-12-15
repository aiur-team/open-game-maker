// Rewrites e2e/shard-timings.json from CI logs of the web browser shards (#3027 follow-up). Pass the job logs of one
// or more runs (`gh api repos/<owner>/<repo>/actions/jobs/<id>/logs > web-1.log`); each spec file's seconds are its
// tests' durations summed per run, averaged over the runs given. A run is every log sharing a `run:<name>` prefix,
// or one file per run when no prefix is given.
//   node e2e/support/shard-timings.mjs run:a web1.log web2.log run:b web1.log web2.log
import { readFileSync, writeFileSync } from 'node:fs';
import process from 'node:process';
import { URL, pathToFileURL } from 'node:url';
import console from 'node:console';

const line = /\[(?:desktop|phone)\] › (e2e\/\S+?\.spec\.ts):\d+:\d+ › .*\((\d+(?:\.\d+)?)(ms|s|m)\)\s*$/;
export function summarizeTimings(args, readLog) {
  const runs = [];
  let grouped = false;
  for (const arg of args) {
    if (arg.startsWith('run:')) {
      grouped = true;
      runs.push(new Map());
      continue;
    }
    if (!grouped) runs.push(new Map());
    const run = runs.at(-1);
    for (const text of readLog(arg).split('\n')) {
      const match = line.exec(text);
      if (!match) continue;
      const value = Number(match[2]);
      const seconds = match[3] === 'ms' ? value / 1000 : match[3] === 'm' ? value * 60 : value;
      run.set(match[1], (run.get(match[1]) ?? 0) + seconds);
    }
  }
  if (!runs.some((run) => run.size)) throw new Error('no Playwright test durations found in the logs given');
  const files = [...new Set(runs.flatMap((run) => [...run.keys()]))].sort();
  return Object.fromEntries(
    files.map((file) => {
      const seen = runs.filter((run) => run.has(file)).map((run) => run.get(file));
      return [file, Math.round(seen.reduce((a, b) => a + b, 0) / seen.length)];
    }),
  );
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const timings = summarizeTimings(process.argv.slice(2), (file) => readFileSync(file, 'utf8'));
  const out = new URL('../shard-timings.json', import.meta.url);
  writeFileSync(out, JSON.stringify(timings, null, 2) + '\n');
  console.log(
    `${Object.keys(timings).length} spec files, ${Math.round(Object.values(timings).reduce((a, b) => a + b, 0) / 60)} min in all`,
  );
}
