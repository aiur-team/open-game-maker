#!/usr/bin/env node
// The next free ticket for an agent, from the live tickets of both repositories.
// node scripts/next-ticket.mjs [--role ui,app] [--on cloud|pc|nuc] [--list 10] [--claim <your name>] [--release <core#123> ]
import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';

/** A cloud session may know a repository only by its old name. */
const REPOS = {
  core: ['aiur-team/open-game-maker', 'its-everdred/open-game-maker'],
  games: ['its-everdred/open-games'],
};
const PLACES = { cloud: 'a cloud agent', pc: 'the machine for browsers and renders', nuc: 'the studio machine' };

// The creator's order; every other epic comes after these (docs/build-order/README.md).
const EPIC_ORDER = ['editor', 'settings', 'catalog', 'make'];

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

/** Free tickets, in the creator's order of epics and then most urgent first. A ticket whose files somebody is changing right now is left out. */
export function free(tickets, { roles = [], place } = {}) {
  const taken = tickets.filter((t) => t.labels.includes('agent:in-progress'));
  const busy = (t) =>
    taken.some((other) => other.repo === t.repo && other.plan.files.some((a) => t.plan.files.some((b) => sameFile(a, b))));
  const rank = (t) => Number(t.labels.find((l) => l.startsWith('priority:'))?.slice(9) ?? 9);
  const turn = (t) => Math.min(...EPIC_ORDER.map((epic, i) => (t.labels.includes(`epic:${epic}`) ? i : EPIC_ORDER.length)));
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
    .sort((a, b) => turn(a) - turn(b) || rank(a) - rank(b) || b.unblocks - a.unblocks || a.number - b.number);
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

const gh = (...args) => execFileSync('gh', ['api', ...args], { encoding: 'utf8', maxBuffer: 1 << 28, stdio: 'pipe' });

/** GitHub says 403 for too many requests too, and that is no answer about access. */
const isRefused = ({ stderr = '' }) => /HTTP (403|404)/.test(stderr) && !/rate limit/i.test(stderr);

/** The name this machine may read the repository by, or none. Any other failure is thrown: it says nothing about access. */
function nameOf(repo, api) {
  return REPOS[repo].find((name) => {
    try {
      return api(`repos/${name}`, '--silent') !== undefined;
    } catch (error) {
      if (isRefused(error)) return false;
      throw error;
    }
  });
}

/** The open tickets of a repository, over REST: cloud sessions have no GraphQL, and `--paginate` can stop early there. */
function read(repo, name, api) {
  const size = 100;
  const issues = [];
  for (let page = 1; issues.length === (page - 1) * size; page += 1) {
    const query = `state=open&sort=created&direction=asc&per_page=${size}&page=${page}`;
    issues.push(...JSON.parse(api(`repos/${name}/issues?${query}`)));
  }
  return issues
    .filter((issue) => !issue.pull_request)
    .map(({ number, title, html_url: url, body, labels, issue_dependencies_summary: links }) => ({
      repo, name, number, title, url,
      plan: readPlan(body ?? ''),
      labels: labels.map((label) => label.name),
      openBlockers: links.blocked_by,
      unblocks: links.blocking,
    }));
}

/** The tickets of every repository this machine may read, and those it may not. Without the app's own there is no list. */
export function readAll(api = gh) {
  const names = Object.keys(REPOS).map((repo) => [repo, nameOf(repo, api)]);
  const closed = names.filter(([, name]) => !name).map(([repo]) => repo);
  if (closed.includes('core')) throw new Error(`no access to ${REPOS.core[0]}`);
  return { closed, tickets: names.filter(([, name]) => name).flatMap(([repo, name]) => read(repo, name, api)) };
}

const path = (t) => `repos/${t.name}/issues/${t.number}`;
const swap = (t, from, to) => {
  gh(`${path(t)}/labels`, '-f', `labels[]=${to}`);
  try { gh('-X', 'DELETE', `${path(t)}/labels/${from}`); } catch { /* it was not there */ }
};
const say = (t, body) => gh(`${path(t)}/comments`, '-f', `body=${body}`);

function claim(t, name) {
  say(t, `Claimed by ${name}`);
  const since = new Date(Date.now() - 10 * 60_000).toISOString();
  const comments = JSON.parse(gh(`${path(t)}/comments?per_page=100&since=${since}`));
  if (holder(comments.map(({ body, created_at: at }) => ({ body, at }))) !== name) return false;
  swap(t, 'agent:queued', 'agent:in-progress');
  return true;
}

function main(argv) {
  const option = (name) => (argv.includes(`--${name}`) ? argv[argv.indexOf(`--${name}`) + 1] : undefined);
  if (option('release')) {
    const [repo, number] = option('release').split('#');
    const ticket = { number, name: nameOf(repo, gh) };
    if (!ticket.name) throw new Error(`no access to ${REPOS[repo][0]}`);
    say(ticket, `Released by ${option('claim') ?? 'its agent'}`);
    return swap(ticket, 'agent:in-progress', 'agent:queued');
  }
  const { tickets, closed } = readAll();
  for (const repo of closed) console.log(`No access to ${REPOS[repo][0]}: its tickets are not in this list.`);
  const list = free(tickets, { roles: option('role')?.split(','), place: option('on') });
  const name = option('claim');
  const mine = name && list.find((t) => claim(t, name));
  if (name && !mine) return console.log('No free ticket for this choice.');
  for (const t of mine ? [mine] : list.slice(0, Number(option('list') ?? 1)))
    console.log(`${t.repo}#${t.number}  ${t.title}\n  ${t.url}\n  ${t.labels.filter((l) => /^(priority|complexity|role|epic):/.test(l)).join(' ')}`);
  if (!mine) console.log(`${list.length} free`);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  try {
    main(process.argv.slice(2));
  } catch (error) {
    console.error(`GitHub did not answer as needed, so this says nothing about free tickets: ${error.stderr || error.message}`);
    process.exitCode = 1;
  }
}
