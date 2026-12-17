import { appendFileSync, existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs';

const [state, log, attention, status] = process.argv.slice(2);
if (!state || !log || status === undefined) throw new Error('missing reconciliation alert arguments');
const previous = existsSync(state) ? JSON.parse(readFileSync(state, 'utf8')) : [];
if (!Array.isArray(previous) || previous.some((key) => typeof key !== 'string')) throw new Error('invalid alert state');
const incidents = new Set();
if (status !== '0') {
  let hostFailure = false;
  for (const line of readFileSync(log, 'utf8').split('\n')) {
    const post =
      /^prototype review ([\da-f-]{36}) still pending\b/u.exec(line) ??
      /^could not retry prototype review from ([\da-f-]{36})\.json/u.exec(line) ??
      /^could not retry prototype review ([\da-f-]{36})\b/u.exec(line);
    const gap = /^prototype review missing for (\S+) build (\S+)/u.exec(line);
    if (post) incidents.add(`post ${post[1]}`);
    if (gap) incidents.add(`build ${gap[1]} ${gap[2]}`);
    if (/review check failed|no answer from|could not read the prototype review outbox key/iu.test(line))
      hostFailure = true;
  }
  if (!incidents.size || hostFailure) {
    incidents.add('host');
    for (const key of previous) if (key !== 'host') incidents.add(key);
  }
}
const alerted = new Set(previous.filter((key) => incidents.has(key)));
if (attention)
  for (const key of incidents) {
    if (alerted.has(key)) continue;
    appendFileSync(
      attention,
      `${new Date().toISOString()} published prototype review reconciliation: ${key} (exit ${status}): ${log}\n`,
      { mode: 0o600 },
    );
    alerted.add(key);
  }
const temporary = `${state}.${process.pid}.tmp`;
writeFileSync(temporary, JSON.stringify([...alerted]), { mode: 0o600 });
renameSync(temporary, state);
