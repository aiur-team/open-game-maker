import { execFileSync, spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import {
  closeSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { Github, batchBranch, isSha, type Candidate, type Pull } from './core-batch-github.ts';
import { queueTickets } from './core-batch-queue.ts';
import { restackOpen } from './restack-discovery.ts';

type Batch = {
  branch: string;
  base: string;
  head: string;
  members: Candidate[];
  includePC: boolean;
  localLog: string;
  pr?: number;
};

const id = new Date().toISOString().replace(/[-:.]/g, '') + '-' + randomBytes(3).toString('hex');
const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const state = resolve(process.env.CORE_BATCH_STATE_DIR ?? join(homedir(), '.local/state/ogm/core-batch'));
const remote = process.env.CORE_BATCH_REMOTE ?? 'origin';
const github = new Github(process.env.CORE_BATCH_REPO ?? 'its-everdred/open-game-maker');
const pending = join(state, 'pending.json');
const logDir = join(state, 'logs');
const options = process.argv.slice(2);
const dryRun = options.includes('--dry-run');
const includePC = options.includes('--include-pc');
const maxSize = Number(process.env.CORE_BATCH_MAX_SIZE ?? 4);
const protectedPath =
  /^(?:\.github\/|\.claude\/|\.codex\/|executor\/|ops\/executor\/(?:core-batch|restack|host-steps\.ts$|ship-on-green\.ts$)|scripts\/[^/]*merge)|(?:^|\/)(?:\.env[^/]*|AGENTS\.md|CLAUDE\.md)$|(?:^|\/)skills\//;
const scratchGitEnv = { ...process.env, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null' };
let scratch = '';

function git(repo: string, ...args: string[]) {
  return execFileSync('git', ['-C', repo, '-c', 'core.hooksPath=/dev/null', ...args], {
    encoding: 'utf8',
    timeout: 5 * 60_000,
    env: { ...process.env, GIT_TERMINAL_PROMPT: '0' },
  }).trim();
}

function readState<T>(file: string): T | undefined {
  return existsSync(file) ? (JSON.parse(readFileSync(file, 'utf8')) as T) : undefined;
}
function writeState(file: string, value: unknown) {
  const tmp = `${file}.${id}`;
  writeFileSync(tmp, JSON.stringify(value), { mode: 0o600, flag: 'wx' });
  renameSync(tmp, file);
}

function remoteUrl() {
  return remote === 'origin' ? git(root, 'remote', 'get-url', 'origin') : remote;
}
function remoteMain() {
  const sha = git(root, 'ls-remote', '--refs', remoteUrl(), 'refs/heads/main').split(/\s/)[0];
  if (!isSha(sha)) throw new Error('could not resolve remote main');
  return sha;
}
function remoteMatches(batch: Batch) {
  const expected = new Map<string, string>([
    ['refs/heads/main', batch.base],
    [`refs/heads/${batch.branch}`, batch.head],
    ...batch.members.map(({ number, sha }) => [`refs/pull/${number}/head`, sha] as const),
  ]);
  const actual = new Map(
    git(root, 'ls-remote', '--refs', remoteUrl(), ...expected.keys())
      .split('\n')
      .filter(Boolean)
      .map((line) => {
        const [sha, ref] = line.split('\t');
        return [ref, sha] as const;
      }),
  );
  return [...expected].every(([ref, sha]) => actual.get(ref) === sha);
}

function newScratch() {
  scratch ||= mkdtempSync(join(state, 'run-'));
  const repo = mkdtempSync(join(scratch, 'git-'));
  git(repo, 'init', '--bare', '--template=', '-q');
  return repo;
}
function isAncestor(repo: string, ancestor: string, descendant: string) {
  const result = spawnSync('git', ['-C', repo, 'merge-base', '--is-ancestor', ancestor, descendant]);
  if (result.status !== 0 && result.status !== 1) throw new Error('could not verify merge ancestry');
  return result.status === 0;
}

function embeddedPull(repo: string, base: string, head: string, members: Candidate[], open: Pull[]) {
  return open.find(
    (pr) =>
      !(pr.head.repo?.full_name.toLowerCase() === github.repo.toLowerCase() && pr.head.ref.startsWith(batchBranch)) &&
      !members.some((member) => member.number === pr.number) &&
      isSha(pr.head.sha) &&
      spawnSync('git', ['-C', repo, 'cat-file', '-e', `${pr.head.sha}^{commit}`]).status === 0 &&
      isAncestor(repo, pr.head.sha, head) &&
      !isAncestor(repo, pr.head.sha, base),
  );
}

function sameMember(actual: Candidate | undefined, expected: Candidate) {
  return (
    actual?.sha === expected.sha &&
    actual.owningTicket === expected.owningTicket &&
    actual.tickets.join(',') === expected.tickets.join(',') &&
    actual.closes.join(',') === expected.closes.join(',') &&
    actual.uiReview?.designSources.join('\0') === expected.uiReview?.designSources.join('\0')
  );
}

function retire(batch: Batch, pr?: Pull) {
  if (pr?.state === 'open' && pr.head.ref === batch.branch && pr.head.sha === batch.head) {
    github.api(`pulls/${pr.number}`, 'PATCH', { state: 'closed' });
  }
  const ref = `refs/heads/${batch.branch}`;
  // A moved ref belongs to the operator. The lease permits deletion only of our exact head.
  if (git(root, 'ls-remote', '--refs', remoteUrl(), ref).startsWith(`${batch.head}\t`)) {
    git(root, 'push', `--force-with-lease=${ref}:${batch.head}`, remoteUrl(), `:${ref}`);
  }
  rmSync(pending, { force: true });
}

function redFile(base: string, member: Candidate) {
  return join(state, `red-${base}-${member.number}-${member.sha}.json`);
}

function sendBack(base: string, member: Candidate, evidence: string, allowPC: boolean) {
  const file = redFile(base, member);
  if (existsSync(file)) return;
  const current = github.candidate(github.pull(member.number), allowPC, false);
  if (!sameMember(current, member) || remoteMain() !== base) {
    console.log(`#${member.number}: failure deferred because the head, holds or main changed`);
    return;
  }
  github.api(`issues/${member.owningTicket}/comments`, 'POST', {
    body: `Executor: core batch validation failed for PR #${member.number} at \`${member.sha}\` on main \`${base}\`. ${evidence}\n\nUpdate the PR and rerun the affected checks. The batch queue will consider a new head.`,
  });
  writeState(file, { batch: id, evidence });
  console.log(`#${member.number}: returned for rework`);
}

function memberKey(members: Candidate[]) {
  return members.map(({ number, sha }) => `${number}@${sha}`).join(',');
}

function hostedRed(batch: Batch, runUrl?: string) {
  const file = join(state, `hosted-${batch.base}.json`);
  const failed = readState<string[]>(file) ?? [];
  writeState(file, [...new Set([...failed, memberKey(batch.members)])]);
  if (batch.members.length === 1) {
    const url = runUrl?.startsWith(`https://github.com/${github.repo}/`) ? ` [GitHub Actions details](${runUrl}).` : '';
    sendBack(
      batch.base,
      batch.members[0],
      `The protected batch's GitHub required check failed.${url}`,
      batch.includePC,
    );
  }
}

function finishLanding(batch: Batch, number: number, mergeSha: string | null | undefined) {
  if (!mergeSha || !isSha(mergeSha)) throw new Error(`Batch PR #${number} has no confirmed merge commit`);
  const waiting = github.verifyBatchMerge(number, mergeSha, batch.base, batch.head, batch.members);
  if (waiting.length) {
    console.log(
      `Batch PR #${number} waiting for GitHub to record member merges: ${waiting.map((pr) => `#${pr}`).join(' ')}`,
    );
    return;
  }
  console.log(
    `Batch PR #${number} landed at ${mergeSha}: ${batch.members.map(({ number }) => `#${number}`).join(' ')}`,
  );
  retire(batch);
}

function handlePending(batch: Batch, open: Pull[]) {
  const found = open.find((pr) => pr.head.ref === batch.branch && pr.head.sha === batch.head);
  const pr = batch.pr ? github.pull(batch.pr) : found;
  if (pr?.merged) {
    return finishLanding(batch, pr.number, pr.merge_commit_sha);
  }
  const main = remoteMain();
  if (pr?.state === 'closed' || main !== batch.base) {
    if (pr?.state === 'open') {
      const comparison = github.api<{ merge_base_commit: { sha: string } }>(`compare/${batch.head}...${main}`);
      if (comparison.merge_base_commit.sha === batch.head) return;
    }
    console.log('Batch retired because main advanced or its PR closed');
    retire(batch, pr);
    return true;
  }
  if (batch.members.length > maxSize) {
    console.log('Batch retired because it exceeds CORE_BATCH_MAX_SIZE');
    retire(batch, pr);
    return true;
  }
  if (
    pr &&
    (pr.head.ref !== batch.branch ||
      pr.head.sha !== batch.head ||
      pr.base.ref !== 'main' ||
      pr.draft ||
      pr.head.repo?.full_name.toLowerCase() !== github.repo.toLowerCase() ||
      (pr.body ?? '').trimEnd() !== github.batchBody(batch).trimEnd())
  ) {
    console.log(`Batch PR #${pr.number} no longer matches its receipt`);
    retire(batch, pr);
    return;
  }
  for (const member of batch.members) {
    const current = github.candidate(github.pull(member.number), batch.includePC);
    const review = current && github.reviews(member.number, member.sha);
    if (!sameMember(current, member) || review?.blocked || (member.needsApproval && !review?.approved)) {
      console.log(`Batch retired because candidate #${member.number} changed or is held`);
      retire(batch, pr);
      return;
    }
  }
  if (!pr) {
    const ref = `refs/heads/${batch.branch}`;
    if (!git(root, 'ls-remote', '--refs', remoteUrl(), ref).startsWith(`${batch.head}\t`)) {
      retire(batch);
      return;
    }
    const created = github.api<Pull>('pulls', 'POST', {
      head: batch.branch,
      base: 'main',
      title: `Core batch: ${batch.members.length} PR${batch.members.length === 1 ? '' : 's'}`,
      body: github.batchBody(batch),
    });
    writeState(pending, { ...batch, pr: created.number });
    console.log(`Batch PR #${created.number} opened at ${batch.head}`);
    return;
  }
  const verdict = github.required(batch.head, true);
  if (verdict.state === 'pending') {
    console.log(`Batch PR #${pr.number} waiting for GitHub required at ${batch.head}`);
    return;
  }
  if (verdict.state === 'retry') {
    console.log(`Batch PR #${pr.number} did not complete GitHub required; retrying without rework`);
    retire(batch, pr);
    return;
  }
  if (verdict.state === 'red') {
    hostedRed(batch, verdict.url);
    console.log(`Batch PR #${pr.number} failed GitHub required`);
    retire(batch, pr);
    return;
  }
  const repo = newScratch();
  git(repo, 'fetch', '-q', '--no-tags', '--', remoteUrl(), `refs/heads/${batch.branch}:refs/heads/batch`);
  if (git(repo, 'rev-parse', 'refs/heads/batch') !== batch.head || !isAncestor(repo, batch.base, batch.head))
    return retire(batch, pr);
  const currentPulls = github.pulls();
  if (!github.hostStepsReady(batch.members, currentPulls)) return retire(batch, pr);
  const embedded = embeddedPull(repo, batch.base, batch.head, batch.members, currentPulls);
  if (embedded) {
    console.log(`Batch carries unselected PR #${embedded.number}`);
    retire(batch, pr);
    return;
  }
  // A matched PR head alone does not guard against main moving during the merge request.
  github.requireFreshMain();
  if (!remoteMatches(batch)) {
    console.log(`Batch PR #${pr.number} retired because main or a member ref advanced`);
    retire(batch, pr);
    return true;
  }
  finishLanding(batch, pr.number, github.mergeBatch(pr.number, batch.head));
}

function ordered(pulls: Pull[], base: string) {
  const candidates = pulls
    .map((pull) => github.candidate(pull, includePC))
    .filter((pr): pr is Candidate => Boolean(pr && !existsSync(redFile(base, pr))));
  if (!candidates.length) return candidates;
  const queue = queueTickets(root);
  if (queue.some((ticket) => !Number.isSafeInteger(ticket) || ticket < 1))
    throw new Error('invalid ranked queue ticket number');
  const ranks = new Map([...new Set(queue)].map((ticket, index) => [ticket, index]));
  const rank = ({ tickets }: Candidate) =>
    Math.min(Number.MAX_SAFE_INTEGER, ...tickets.map((ticket) => ranks.get(ticket) ?? Number.MAX_SAFE_INTEGER));
  return candidates.sort(
    (a, b) => rank(a) - rank(b) || a.priority - b.priority || a.created.localeCompare(b.created) || a.number - b.number,
  );
}

function sourceTree(base: string, candidates: Candidate[]) {
  const repo = newScratch();
  git(
    repo,
    'fetch',
    '-q',
    '--no-tags',
    '--',
    remoteUrl(),
    'refs/heads/main:refs/heads/main',
    ...candidates.map(({ number }) => `refs/pull/${number}/head:refs/core-batch/${number}`),
  );
  if (git(repo, 'rev-parse', 'refs/heads/main') !== base) throw new Error('main advanced during fetch');
  const eligible = candidates.filter((member) => {
    if (git(repo, 'rev-parse', `refs/core-batch/${member.number}`) !== member.sha) {
      console.log(`#${member.number}: head moved during fetch`);
      return false;
    }
    return !isAncestor(repo, member.sha, base);
  });
  return { repo, eligible };
}

function merge(repo: string, parent: string, member: Candidate): string | undefined {
  const node = spawnSync('git', ['-C', repo, 'merge-tree', '--write-tree', parent, member.sha], {
    encoding: 'utf8',
    env: scratchGitEnv,
  });
  if (node.status === 1) return;
  if (node.status !== 0) throw new Error(`could not build the merge for #${member.number}: ${node.stderr}`);
  const tree = node.stdout.split('\n')[0];
  const message = [`Merge core PR #${member.number}`, '', ...member.closes.map((ticket) => `Closes #${ticket}`)].join(
    '\n',
  );
  return git(
    repo,
    '-c',
    'user.name=OGM Executor',
    '-c',
    'user.email=executor@localhost',
    'commit-tree',
    tree,
    '-p',
    parent,
    '-p',
    member.sha,
    '-m',
    message,
  );
}

function runChecks(repo: string, head: string, base: string, members: Candidate[], index: number) {
  const dir = join(scratch, `ci-${index}`);
  mkdirSync(dir);
  git(dir, 'init', '--template=', '-q');
  writeFileSync(join(dir, '.git/objects/info/alternates'), `${repo}/objects\n`);
  execFileSync('git', ['-C', dir, '-c', 'core.hooksPath=/dev/null', 'checkout', '-q', '--detach', head], {
    env: scratchGitEnv,
  });
  const name = `${id}-${index}.log`;
  const log = join(logDir, name);
  const fd = openSync(log, 'wx', 0o600);
  console.log(`CI set [${members.map(({ number }) => number).join(' ')}] at ${head} (logs/${name})`);
  const run = (cmd: string, args: string[]) =>
    spawnSync(cmd, args, {
      cwd: root,
      stdio: ['ignore', fd, fd],
      env: {
        ...process.env,
        GH_TOKEN: '',
        GITHUB_TOKEN: '',
        GH_ENTERPRISE_TOKEN: '',
        SSH_AUTH_SOCK: '',
      },
    }).status;
  try {
    const pcRunner =
      process.env.CORE_BATCH_PC_RUNNER ??
      (process.env.CORE_BATCH_PC_HOST ? join(root, 'executor/core-batch-pc.sh') : undefined);
    const nucRunner = process.env.CORE_BATCH_NUC_RUNNER;
    const args = [dir, base];
    const onPC = pcRunner ? run(pcRunner, args) : undefined;
    if (onPC === 0 || onPC === 1) return { code: onPC, log };
    const code = nucRunner
      ? run(nucRunner, args)
      : run(join(homedir(), '.local/state/ogm/scratch/heavy-run.sh'), [
          join(root, 'ops/executor/core-batch-isolate.sh'),
          ...args,
        ]);
    return { code, log };
  } finally {
    closeSync(fd);
    rmSync(dir, { recursive: true, force: true });
  }
}

function approvedCandidates(repo: string, base: string, eligible: Candidate[]) {
  return eligible.filter((member) => {
    const reviews = github.reviews(member.number, member.sha);
    const changed = git(repo, 'diff', '--name-only', '--no-renames', '-z', `${base}...${member.sha}`).split('\0');
    member.needsApproval = changed.some((path) => protectedPath.test(path));
    if (reviews.blocked || (member.needsApproval && !reviews.approved)) {
      console.log(`#${member.number}: waiting for review of this head`);
      return false;
    }
    return true;
  });
}

function build(base: string, candidates: Candidate[], open: Pull[]) {
  const { repo, eligible } = sourceTree(base, candidates);
  const approved = approvedCandidates(repo, base, eligible);
  const hosted = readState<string[]>(join(state, `hosted-${base}.json`)) ?? [];
  let index = 0;
  let baseGreen: boolean | undefined;

  const check = (head: string, members: Candidate[]) => runChecks(repo, head, base, members, ++index);

  function bisect(
    prefix: Candidate[],
    parent: string,
    remaining: Candidate[],
    passingLog = '',
  ): { head: string; members: Candidate[]; localLog: string } {
    const set = [];
    let head = parent;
    for (const member of remaining) {
      const embedded = embeddedPull(repo, base, member.sha, [...prefix, ...set, member], open);
      if (embedded) {
        console.log(`#${member.number}: waiting for embedded PR #${embedded.number} to land first`);
        continue;
      }
      const merged = merge(repo, head, member);
      if (merged) {
        set.push(member);
        head = merged;
        if (prefix.length + set.length === maxSize) break;
      } else if (head === base || !merge(repo, base, member)) {
        sendBack(
          base,
          member,
          'This head conflicts with the pinned main. Resolve the reported merge conflict.',
          includePC,
        );
      } else {
        console.log(`#${member.number}: conflicts with its batch prefix and will retry on the next main`);
      }
    }
    if (!set.length) return { head: parent, members: prefix, localLog: passingLog };
    const combined = [...prefix, ...set];
    const result = hosted.includes(memberKey(combined)) ? { code: 1, log: '' } : check(head, combined);
    if (result.code === 0 || result.code === 3) {
      return {
        head,
        members: combined,
        localLog:
          (result.code === 3 ? 'Offline dependency miss. Hosted validation selected.' : 'Passed') +
          ` (\`${result.log.split('/').at(-1)}\`).`,
      };
    }
    if (result.code !== 1) throw new Error('CI runner unavailable or interrupted; retrying without rework');
    if (set.length > 1) {
      console.log(`CI set [${set.map(({ number }) => number).join(' ')}] red; bisecting in halves`);
      const middle = Math.floor(set.length / 2);
      const left = bisect(prefix, parent, set.slice(0, middle), passingLog);
      return bisect(left.members, left.head, set.slice(middle), left.localLog);
    }
    const [member] = set;
    if (!result.log) return { head: parent, members: prefix, localLog: passingLog };
    const solo = prefix.length ? merge(repo, base, member) : head;
    const isolated = !solo ? undefined : prefix.length ? check(solo, [member]) : result;
    if (isolated?.code === 1) {
      baseGreen ??= check(base, []).code === 0;
      if (baseGreen) {
        const output = readFileSync(isolated.log, 'utf8');
        const stage = output.match(/^core batch CI gate failed: (install|lint|typecheck|test|build)$/m)?.[1];
        const errorCode = output.match(
          /\b(?:TS\d{4}|ERR_PNPM_(?:OUTDATED_LOCKFILE|LOCKFILE_CONFIG_MISMATCH|NO_LOCKFILE|BROKEN_LOCKFILE))\b/,
        )?.[0];
        const step = stage ? ` at \`${stage}\`` : '';
        const code = errorCode ? ` (\`${errorCode}\`)` : '';
        sendBack(
          base,
          member,
          `Isolated affected-package CI failed${step}${code} (batch log \`${isolated.log.split('/').at(-1)}\`).`,
          includePC,
        );
      } else {
        console.log(`#${member.number}: main also failed validation; retrying without rework`);
      }
    } else {
      console.log(`#${member.number}: failed only alongside the passing prefix or could not be tested; deferred`);
    }
    return { head: parent, members: prefix, localLog: passingLog };
  }

  const result = bisect([], base, approved);
  if (!result.members.length) return;
  if (remoteMain() !== base) throw new Error('main advanced after CI; discarded the tested union');
  const batch: Batch = { branch: batchBranch + id, base, ...result, includePC };
  writeState(pending, batch);
  git(repo, 'push', remoteUrl(), `${batch.head}:refs/heads/${batch.branch}`);
  handlePending(batch, []);
}

function main() {
  if (options.some((arg) => arg !== '--dry-run' && arg !== '--include-pc')) {
    throw new Error('usage: core-batch.sh [--dry-run] [--include-pc]');
  }
  if (!Number.isSafeInteger(maxSize) || maxSize < 1) throw new Error('CORE_BATCH_MAX_SIZE must be a positive integer');
  let open = github.pulls();
  const batch = readState<Batch>(pending);
  if (batch && !dryRun) {
    if (!handlePending(batch, open)) return;
    open = github.pulls();
  }
  const base = remoteMain();
  const restack = restackOpen(github, open, base, remoteUrl(), state, dryRun);
  open = restack.open;
  const eligible = open.filter((pull) => !restack.held.has(pull.number));
  const candidates = ordered(eligible, base);
  console.log(`Core batch on ${base}: [${candidates.map(({ number }) => number).join(' ')}]`);
  if (candidates.length && !dryRun) build(base, candidates, open);
}

let status = 0;
try {
  mkdirSync(logDir, { recursive: true, mode: 0o700 });
  if (process.env.CORE_BATCH_LOCK_HELD !== state) {
    const child = spawnSync(
      'flock',
      ['-n', '-E', '75', join(state, 'lock'), process.execPath, process.argv[1], ...options],
      {
        stdio: 'inherit',
        env: { ...process.env, CORE_BATCH_LOCK_HELD: state },
      },
    );
    if ([0, 2].includes(child.status ?? -1)) process.exit(child.status ?? 2);
    if (child.status === 75) console.log('Another core batch owns the lock');
    else throw child.error ?? new Error('core-batch worker did not finish');
  } else {
    main();
  }
} catch (error) {
  status = 2;
  console.error(error instanceof Error ? error.message : String(error));
} finally {
  if (scratch) rmSync(scratch, { recursive: true, force: true });
}
console.log(`exit=${status} core-batch ${id}`);
process.exitCode = status;
