#!/usr/bin/env node
/*
 * order.mjs <graph.json> [--json]: checks a planning pack's graph with the build-order planner of aiur v1.
 * OGM_AIUR_ORDER=<directory with readOrder.ts and analyzeOrder.ts> uses that copy instead of the newest one.
 */
/* global AbortSignal, console, fetch, process */
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const REPO = 'aiur-team/aiur';
const FOLDER = 'components/group-build-order/planner';
const FILES = ['readOrder.ts', 'analyzeOrder.ts'];

const fail = (message) => {
  console.error(`gm-build-order: ${message}`);
  process.exit(1);
};
const get = async (url) => {
  const response = await fetch(url, { signal: AbortSignal.timeout(15_000) });
  if (!response.ok) throw new Error(`${url}: ${response.status}`);
  return response.text();
};

async function planner() {
  if (process.env.OGM_AIUR_ORDER) return { folder: process.env.OGM_AIUR_ORDER, commit: 'given folder' };
  const cache = join(homedir(), '.cache', 'ogm', 'aiur-order');
  const whole = (name) => FILES.every((file) => existsSync(join(cache, name, file)));
  try {
    const commits = `https://api.github.com/repos/${REPO}/commits?sha=v1&per_page=1&path=${FOLDER}`;
    const commit = JSON.parse(await get(commits))[0].sha;
    if (!whole(commit)) {
      const texts = await Promise.all(
        FILES.map((file) => get(`https://raw.githubusercontent.com/${REPO}/${commit}/${FOLDER}/${file}`)),
      );
      mkdirSync(cache, { recursive: true });
      const fresh = mkdtempSync(join(cache, '.new-'));
      FILES.forEach((file, i) => writeFileSync(join(fresh, file), texts[i]));
      renameSync(fresh, join(cache, commit));
    }
    return { folder: join(cache, commit), commit };
  } catch (error) {
    const kept = existsSync(cache) ? readdirSync(cache).filter((name) => !name.startsWith('.') && whole(name)) : [];
    const last = kept.sort((a, b) => statSync(join(cache, a)).mtimeMs - statSync(join(cache, b)).mtimeMs).at(-1);
    if (!last) fail(`the planner of aiur v1 can't be loaded (${error.message}) and none is kept here`);
    console.error(`gm-build-order: newest planner not loaded (${error.message}); using the kept ${last.slice(0, 12)}`);
    return { folder: join(cache, last), commit: last };
  }
}

/** The pack keeps links on each ticket; the planner wants one list of edges. */
function toOrder(pack) {
  const tickets = pack.tickets.map(({ id }) => ({ id }));
  const known = new Set(tickets.map(({ id }) => id));
  const links = ['depends_on', 'serializes_with', 'suggested_after', 'gates'];
  const edges = pack.tickets.flatMap((ticket) =>
    links.flatMap((kind) => (ticket[kind] ?? []).map((to) => ({ kind, from: ticket.id, to }))),
  );
  /* Features and epics are only headings in the pack: the planner knows tickets. */
  for (const { parent, children } of pack.contains ?? [])
    if (known.has(parent))
      for (const to of children) if (known.has(to)) edges.push({ kind: 'contains', from: parent, to });
  const gates = [...new Set(pack.tickets.flatMap(({ gates = [] }) => gates))].map((key) => ({ key }));
  return { revision: String(pack.version ?? 1), tickets, gates, edges };
}

/** Tickets that the final check does not wait for, directly or through others. */
function loose({ capstone, tickets }) {
  const needs = new Map(tickets.map(({ id, depends_on: on = [] }) => [id, on]));
  const seen = new Set();
  const todo = [capstone];
  while (todo.length) {
    const id = todo.pop();
    if (seen.has(id)) continue;
    seen.add(id);
    todo.push(...(needs.get(id) ?? []));
  }
  return tickets.map(({ id }) => id).filter((id) => !seen.has(id));
}

const [file] = process.argv.slice(2).filter((word) => !word.startsWith('--'));
if (!file) fail('usage: order.mjs <graph.json> [--json]');
let pack;
try {
  pack = JSON.parse(readFileSync(file, 'utf8'));
} catch (error) {
  fail(`${file}: ${error.message}`);
}
if (!Array.isArray(pack.tickets)) fail(`${file} has no list of tickets`);
if (!pack.tickets.some(({ id }) => id === pack.capstone))
  fail('no capstone: name the ticket that checks everything together');
const { folder, commit } = await planner();
const load = (name) => import(pathToFileURL(join(folder, name)).href);
const [{ readOrder }, { analyzeOrder }] = await Promise.all(FILES.map(load));

const chain = (result) => (result.cycle ? `: ${result.cycle.join(' -> ')}` : '');
const read = readOrder(toOrder(pack));
if (!read.ok) fail(`${read.message} at ${read.path}${chain(read)}`);
const order = analyzeOrder(read.value);
if (!order.ok) fail(`${order.message} at ${order.path}${chain(order)}`);

const { waves, criticalPath, conflicts, holds } = order;
const result = { waves, criticalPath, conflicts, holds, unchecked: loose(pack), planner: commit };
if (process.argv.includes('--json')) console.log(JSON.stringify(result, null, 2));
else {
  const title = new Map(pack.tickets.map((ticket) => [ticket.id, ticket.title]));
  const name = (id) => (title.get(id) ? `${id} ${title.get(id)}` : id);
  order.waves.forEach((wave, i) => console.log(`wave ${i + 1} (${wave.length}): ${wave.map(name).join('; ')}`));
  for (const [key, value] of Object.entries(result))
    if (key !== 'waves' && key !== 'holds' && value?.length) console.log(`${key}: ${JSON.stringify(value)}`);
  for (const { ticket, on, kind } of order.holds) if (kind === 'gate') console.log(`gate: ${ticket} waits for ${on}`);
}
if (result.unchecked.length) process.exit(1);
