import { execFileSync } from 'node:child_process';
import { appendFileSync, mkdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';

import { Github, batchBranch, isSha } from './core-batch-github.ts';
import { pendingHostSteps } from './host-steps.ts';

type Labels = { name: string }[];
type ListedPull = {
  number: number;
  headRefOid: string;
  headRefName: string;
  isDraft: boolean;
  mergeable: string;
  labels: Labels;
};

const repo = 'its-everdred/open-game-maker';
const github = new Github(repo);
const logPath = process.argv[2] || join(homedir(), '.local/state/ogm/ship-on-green.log');

function log(message: string) {
  appendFileSync(logPath, `${new Date().toISOString()} ${message}\n`);
}

function gh(...args: string[]) {
  return execFileSync('gh', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 60_000 });
}

function held(labels: Labels) {
  return labels.some(({ name }) => name.startsWith('hold'));
}

function isAncestor(ancestor: string, descendant: string): boolean {
  if (!isSha(ancestor) || !isSha(descendant)) throw new Error('invalid commit SHA for ancestry check');
  if (ancestor === descendant) return true;
  const mergeBase = gh(
    'api',
    `repos/${repo}/compare/${ancestor}...${descendant}?per_page=1`,
    '--jq',
    '.merge_base_commit.sha',
  ).trim();
  if (!isSha(mergeBase)) throw new Error('missing merge base for ancestry check');
  return mergeBase === ancestor;
}

function canMerge({ number, headRefOid: sha, headRefName }: ListedPull) {
  const ticket = /^aiur\/(\d+)/.exec(headRefName)?.[1];
  if (ticket) {
    const { labels } = github.api<{ labels: Labels }>(`issues/${ticket}`);
    if (labels.some(({ name }) => name.startsWith('pc:'))) return false;
  }
  const { check_runs } = github.api<{ check_runs: { conclusion: string }[] }>(
    `commits/${sha}/check-runs?check_name=required`,
  );
  if (check_runs[0]?.conclusion !== 'success') return false;

  const open = github.pulls();
  const pull = open.find((entry) => entry.number === number);
  if (!pull) throw new Error('candidate missing from the current open PR list');
  if (pull.state !== 'open' || pull.draft || pull.base.ref !== 'main' || pull.head.sha !== sha || held(pull.labels))
    return false;
  if (pendingHostSteps(pull.body)) {
    log(`held #${number}: pending Host steps`);
    return false;
  }
  const blocked = open.find(
    (entry) =>
      entry.number !== number &&
      entry.head.repo?.full_name.toLowerCase() === repo &&
      pendingHostSteps(entry.body) &&
      isAncestor(entry.head.sha, sha) &&
      !isAncestor(entry.head.sha, pull.base.sha),
  );
  if (blocked) {
    log(`held #${number}: carries #${blocked.number} with pending Host steps`);
    return false;
  }
  return true;
}

function drain(pull: ListedPull) {
  const { number, headRefOid: sha } = pull;
  if (
    pull.isDraft ||
    pull.mergeable !== 'MERGEABLE' ||
    pull.headRefName.startsWith(batchBranch) ||
    held(pull.labels) ||
    !isSha(sha)
  )
    return;
  try {
    if (!canMerge(pull)) return;
  } catch {
    log(`deferred #${number}: could not verify eligibility`);
    return;
  }
  try {
    gh('pr', 'merge', String(number), '-R', repo, '--merge', '--match-head-commit', sha);
  } catch {
    log(`merge refused #${number} at ${sha.slice(0, 9)}`);
    return;
  }
  log(`merged #${number} at ${sha.slice(0, 9)}`);
}

mkdirSync(dirname(logPath), { recursive: true });
const pulls = JSON.parse(
  gh(
    'pr',
    'list',
    '-R',
    repo,
    '--state',
    'open',
    '--base',
    'main',
    '--limit',
    '100',
    '--json',
    'number,isDraft,mergeable,labels,headRefOid,headRefName',
  ),
) as ListedPull[];
for (const pull of pulls) drain(pull);
console.log('exit=0 ship-on-green');
