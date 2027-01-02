#!/usr/bin/env node
// The next free ticket for an agent, from the live tickets of both repositories.
// node scripts/next-ticket.mjs [--role ui,app] [--on cloud|pc|nuc] [--list 10] [--claim <your name>] [--release <core#123> ]
import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';

const REPOS = { core: 'aiur-team/open-game-maker', games: 'its-everdred/open-games' };
const PLACES = { cloud: 'a cloud agent', pc: 'the machine for browsers and renders', nuc: 'the studio machine' };

/** What the plan section of a ticket says. */
export function readPlan(body = '') {
  const plan = body.split('<!-- plan:').at(-1);
  const line = (name) => plan.match(new RegExp(`^- ${name}: (.*)$`, 'm'))?.[1] ?? '';
  return {
    files: [...line('Files').matchAll(/`([^`]+)`/g)].map((m) => m[1]),
    place: line('Works best on'),
    // What is left after the ticket links is something a person or a release has to do first.
    waits: line('Blocked by')
      .replace(/a ticket in the games repository|[\w./-]*#\d+|nothing|,/g, '')
      .trim(),
  };
}

const sameFile = (a, b) => {
  const [x, y] = [a, b].map((path) => path.split('*')[0]);
  return a === b || ((a.includes('*') || a.endsWith('/')) && b.startsWith(x)) || ((b.includes('*') || b.endsWith('/')) && a.startsWith(y));
};

/** Free tickets, most urgent first. A ticket whose files somebody is changing right now is left out. */
export function free(tickets, { roles = [], place } = {}) {
  const taken = tickets.filter((t) => t.labels.includes('agent:in-progress'));
  const busy = (t) =>
    taken.some((other) => other.repo === t.repo && other.plan.files.some((a) => t.plan.files.some((b) => sameFile(a, b))));
  const rank = (t) => Number(t.labels.find((l) => l.startsWith('priority:'))?.slice(9) ?? 9);
  return tickets
    .filter(
      (t) =>
        t.labels.includes('agent:queued') &&
        !t.labels.some((l) => /^(hold|pc:|agent:(in-progress|parked|paused))/.test(l)) &&
        t.openBlockers === 0 &&
        !t.plan.waits &&
        t.plan.files.length > 0 &&
        (!roles.length || roles.some((role) => t.labels.includes(`role:${role}`))) &&
        (!place || t.plan.place === PLACES[place]) &&
        !busy(t),
    )
    .sort((a, b) => rank(a) - rank(b) || b.unblocks - a.unblocks || a.number - b.number);
}

/**
 * Of the agents that claim at the same moment, the first wins. Only the last minutes count: the label guards a ticket
 * after that, and an old claim must not block one that went back to the queue.
 */
export function holder(comments, now = Date.now()) {
  const fresh = comments.filter((c) => now - Date.parse(c.at) < 10 * 60_000).map((c) => c.body);
  const since = fresh.slice(fresh.findLastIndex((c) => c.startsWith('Released by ')) + 1);
  return since.find((c) => c.startsWith('Claimed by '))?.slice(11).split('\n')[0].trim();
}

const gh = (...args) => execFileSync('gh', ['api', ...args], { encoding: 'utf8', maxBuffer: 1 << 28 });
/** Every page, one JSON value a line (`--slurp` is missing in older gh versions). */
const all = (jq, ...args) => gh('--paginate', ...args, '-q', `${jq}|tojson`).split('\n').filter(Boolean).map((line) => JSON.parse(line));

function read(repo) {
  const [owner, name] = REPOS[repo].split('/');
  const query = `query($endCursor:String){repository(owner:"${owner}",name:"${name}"){issues(states:OPEN,first:50,after:$endCursor){
    pageInfo{hasNextPage endCursor} nodes{number title url body labels(first:40){nodes{name}}
    blockedBy(first:30){nodes{state}} blocking(first:30){nodes{state}}}}}}`;
  const open = (links) => links.nodes.filter((n) => n.state === 'OPEN').length;
  return all('.data.repository.issues.nodes[]', 'graphql', '-f', `query=${query}`)
    .map((i) => ({
      repo, number: i.number, title: i.title, url: i.url, plan: readPlan(i.body ?? ''),
      labels: i.labels.nodes.map((l) => l.name), openBlockers: open(i.blockedBy), unblocks: open(i.blocking),
    }));
}

const path = (t) => `repos/${REPOS[t.repo]}/issues/${t.number}`;
const swap = (t, from, to) => {
  gh(`${path(t)}/labels`, '-f', `labels[]=${to}`);
  try { gh('-X', 'DELETE', `${path(t)}/labels/${from}`); } catch { /* it was not there */ }
};
const say = (t, body) => gh(`${path(t)}/comments`, '-f', `body=${body}`);

function claim(t, name) {
  say(t, `Claimed by ${name}`);
  const comments = all('.[]|{body,at:.created_at}', `${path(t)}/comments?per_page=100`);
  if (holder(comments) !== name) return false;
  swap(t, 'agent:queued', 'agent:in-progress');
  return true;
}

function main(argv) {
  const option = (name) => (argv.includes(`--${name}`) ? argv[argv.indexOf(`--${name}`) + 1] : undefined);
  if (option('release')) {
    const [repo, number] = option('release').split('#');
    say({ repo, number }, `Released by ${option('claim') ?? 'its agent'}`);
    return swap({ repo, number }, 'agent:in-progress', 'agent:queued');
  }
  const list = free(Object.keys(REPOS).flatMap(read), { roles: option('role')?.split(','), place: option('on') });
  const name = option('claim');
  const mine = name && list.find((t) => claim(t, name));
  if (name && !mine) return console.log('No free ticket for this choice.');
  for (const t of mine ? [mine] : list.slice(0, Number(option('list') ?? 1)))
    console.log(`${t.repo}#${t.number}  ${t.title}\n  ${t.url}\n  ${t.labels.filter((l) => /^(priority|complexity|role|epic):/.test(l)).join(' ')}`);
  if (!mine) console.log(`${list.length} free`);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) main(process.argv.slice(2));
