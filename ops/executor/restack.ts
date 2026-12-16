import { closeSync, existsSync, fsyncSync, openSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

import type { Pull } from './core-batch-github.ts';
import { delay, recordAttempt, removeRepos, retryDelayed, type Failures } from './restack-backoff.ts';
import { AlreadyReconciled, prepareStack, pushStack, RestackConflict, sameMain, StackChanged } from './restack-git.ts';
import {
  active,
  changedByUser,
  completedWithClosed,
  confirmed,
  owned,
  ready,
  remoteHeads,
  rememberBases,
  visible,
  type Attempt,
} from './restack-recovery.ts';

export type Origin = { id: string; previousRefName: string; currentRefName: string; createdAt: string };
export type MergedPull = Pull & { merged_at: string | null };
export type RestackApi = {
  repo: string;
  origins: (numbers: number[]) => Map<number, Origin>;
  merged: (ref: string) => MergedPull[];
  pull: (number: number) => Pull;
  ready: (pull: Pull) => boolean;
  note: (pull: Pull, body: string) => void;
};
type Intent = Attempt & { origin: Origin; root: number; retryAt: number; attempts: number; prior?: Attempt[] };
type Receipt = {
  processed: string[];
  notified: string[];
  pending: Record<number, Origin>;
  seenNonMain: Record<number, string>;
  parents: Record<string, MergedPull>;
  unresolved: Record<string, { attempts: number; retryAt: number }>;
  failures: Failures;
  intents: Intent[];
};
type Options = { open: Pull[]; main: string; remote: string; state: string; api: RestackApi; dryRun?: boolean };

function descendants(root: Pull, open: Pull[], repo: string) {
  const result = [root];
  const branches = new Set<string>();
  for (let index = 0; index < result.length; index++) {
    const pull = result[index];
    if (
      !owned(pull, repo) ||
      !active(pull) ||
      branches.has(pull.head.ref) ||
      pull.head.ref === 'main' ||
      open.filter((entry) => entry.head.ref === pull.head.ref).length !== 1
    )
      return;
    branches.add(pull.head.ref);
    const children = open.filter((entry) => entry.base.ref === pull.head.ref);
    if (children.some((entry) => entry.base.sha !== pull.head.sha)) return;
    result.push(...children);
  }
  return result;
}

function holdTree(root: Pull, open: Pull[], held: Set<number>) {
  const queue = [root];
  const seen = new Set<number>();
  for (const pull of queue) {
    if (seen.has(pull.number)) continue;
    seen.add(pull.number);
    held.add(pull.number);
    queue.push(...open.filter((entry) => entry.base.ref === pull.head.ref));
  }
}

function parentFor(origin: Origin, open: Pull[], api: RestackApi) {
  const ref = origin.previousRefName;
  if (!ref || ref === 'main' || open.some((entry) => entry.head.ref === ref)) return;
  const all = api.merged(ref);
  if (all.length >= 100) return;
  const matches = all.filter(
    (pull) =>
      pull.state === 'closed' &&
      pull.merged_at &&
      pull.merge_commit_sha &&
      pull.head.ref === ref &&
      owned(pull, api.repo) &&
      pull.merged_at <= origin.createdAt,
  );
  matches.sort((a, b) => (b.merged_at ?? '').localeCompare(a.merged_at ?? ''));
  if (matches.length > 1 && matches[0].merged_at === matches[1].merged_at) return;
  return matches[0];
}

function record(path: string, receipt: Receipt) {
  const temp = `${path}.${process.pid}.tmp`;
  const file = openSync(temp, 'w', 0o600);
  try {
    writeFileSync(file, JSON.stringify(receipt));
    fsyncSync(file);
  } finally {
    closeSync(file);
  }
  renameSync(temp, path);
  const dir = openSync(dirname(path), 'r');
  try {
    fsyncSync(dir);
  } finally {
    closeSync(dir);
  }
}

function notify(api: RestackApi, receipt: Receipt, path: string, pull: Pull, parent: Pull, message: string) {
  const key = `${pull.number}:${pull.head.sha}:${parent.head.sha}:${message}`;
  if (receipt.notified.includes(key)) return;
  api.note(
    pull,
    `Executor: ${message} for PR #${pull.number} at \`${pull.head.sha}\` after parent PR #${parent.number} merged. Please rework the stack and push a new head.`,
  );
  receipt.notified.push(key);
  record(path, receipt);
}

function completeIntent(receipt: Receipt, intent: Intent, path: string, state: string, open: Pull[]) {
  rememberBases(
    receipt.seenNonMain,
    [intent, ...(intent.prior ?? [])].flatMap((attempt) => attempt.updates),
    open,
  );
  if (!receipt.processed.includes(intent.origin.id)) receipt.processed.push(intent.origin.id);
  if (receipt.pending[intent.root]?.id === intent.origin.id) delete receipt.pending[intent.root];
  delete receipt.seenNonMain[intent.root];
  delete receipt.unresolved[intent.origin.id];
  delete receipt.failures[intent.origin.id];
  delete receipt.parents[intent.origin.id];
  receipt.intents = receipt.intents.filter((entry) => entry !== intent);
  record(path, receipt);
  removeRepos(intent, state);
}

function discardIntent(receipt: Receipt, intent: Intent, path: string, state: string, open: Pull[]) {
  rememberBases(receipt.seenNonMain, intent.updates, open);
  receipt.intents = receipt.intents.filter((entry) => entry !== intent);
  record(path, receipt);
  removeRepos(intent, state);
}

function prepareReplacement(options: Options, intent: Intent, receipt: Receipt, path: string, closedSafe = false) {
  const { open, api, state, remote, main } = options;
  const root = open.find((pull) => pull.number === intent.root);
  const parent = receipt.parents[intent.origin.id];
  if (!root || !parent || root.base.ref !== 'main' || root.base.sha !== main) return false;
  const stack = descendants(root, open, api.repo);
  if (
    !stack ||
    (!closedSafe && stack.length !== intent.updates.length) ||
    !stack.every(
      (pull) =>
        intent.updates.some(
          (update) =>
            update.pull.number === pull.number &&
            update.pull.head.ref === pull.head.ref &&
            update.pull.head.sha === pull.head.sha,
        ) && confirmed(api, pull),
    )
  )
    return false;
  const prepared = prepareStack(state, remote, main, parent, stack);
  let retained = false;
  try {
    if (
      !stack.every((pull) => confirmed(api, pull)) ||
      !sameMain(remote, main, prepared.repo) ||
      (closedSafe &&
        completedWithClosed([intent, ...(intent.prior ?? [])], remoteHeads(remote, intent).heads, open, api, remote) !==
          'replaceable')
    )
      return false;
    const prior = [...(intent.prior ?? []), { main: intent.main, repo: intent.repo, updates: intent.updates }];
    Object.assign(intent, { main, repo: prepared.repo, updates: prepared.updates, prior });
    retained = true;
    record(path, receipt);
    removeRepos(intent, state, true);
    return true;
  } finally {
    if (!retained) prepared.dispose();
  }
}

function recoverIntents(options: Options, receipt: Receipt, path: string, held: Set<number>) {
  const { open, remote, state, api, dryRun } = options;
  let changed = false;
  for (const intent of [...receipt.intents]) {
    if (!dryRun) removeRepos(intent, state, true);
    const hold = () => {
      for (const { pull } of [intent, ...(intent.prior ?? [])].flatMap((attempt) => attempt.updates)) {
        held.add(pull.number);
        const current = open.find((entry) => entry.number === pull.number);
        if (current) holdTree(current, open, held);
      }
    };
    let remoteState: ReturnType<typeof remoteHeads>;
    try {
      remoteState = remoteHeads(remote, intent);
    } catch {
      console.log(`#${intent.root}: cannot verify the pending branch update`);
      hold();
      continue;
    }
    let closedOutcome: ReturnType<typeof completedWithClosed>;
    try {
      if (!dryRun) {
        closedOutcome = completedWithClosed([intent, ...(intent.prior ?? [])], remoteState.heads, open, api, remote);
        if (closedOutcome === 'completed' || closedOutcome === 'obsolete') {
          if (closedOutcome === 'completed') completeIntent(receipt, intent, path, state, open);
          else discardIntent(receipt, intent, path, state, open);
          continue;
        }
      }
    } catch {
      hold();
      continue;
    }
    if (remoteState.state === 'next') {
      if (visible(remoteState.attempt, open, api.repo) && !dryRun) completeIntent(receipt, intent, path, state, open);
      else {
        hold();
        changed = true;
      }
      continue;
    }
    if (remoteState.state === 'changed' && !dryRun) {
      try {
        if (changedByUser(intent, remoteState.heads, options)) {
          discardIntent(receipt, intent, path, state, open);
          continue;
        }
      } catch {
        // Wait for a fresh PR snapshot before replacing the intent.
      }
    }
    hold();
    if (remoteState.state !== 'old' || dryRun || Date.now() < intent.retryAt || !existsSync(intent.repo)) continue;
    if (
      intent.prior?.some((attempt) =>
        attempt.updates.some(
          ({ pull }) =>
            open.some((entry) => entry.number === pull.number) &&
            !intent.updates.some((entry) => entry.pull.number === pull.number),
        ),
      )
    )
      continue;
    if (
      intent.prior?.some((attempt) =>
        attempt.updates.some(({ pull }) => !open.some((entry) => entry.number === pull.number)),
      ) &&
      closedOutcome !== 'replaceable'
    )
      continue;
    try {
      if (
        options.main !== intent.main ||
        (closedOutcome === 'replaceable' &&
          intent.updates.some(({ pull }) => !open.some((entry) => entry.number === pull.number)))
      ) {
        if (!prepareReplacement(options, intent, receipt, path, closedOutcome === 'replaceable')) continue;
      } else if (
        !intent.updates.every(({ pull }) => confirmed(api, pull)) ||
        !sameMain(remote, intent.main, intent.repo)
      ) {
        console.log(`#${intent.root}: pending update no longer matches the PRs or main`);
        continue;
      }
      pushStack(intent.repo, remote, intent.updates);
      changed = true;
    } catch {
      try {
        changed ||= remoteHeads(remote, intent).state === 'next';
      } catch {
        // Keep the intent until the remote refs can be verified.
      }
    }
    intent.attempts++;
    intent.retryAt = Date.now() + delay(intent.attempts);
    record(path, receipt);
  }
  return changed;
}

function processStack(
  options: Options,
  root: Pull,
  parent: Pull,
  stack: Pull[],
  origin: Origin,
  receipt: Receipt,
  path: string,
): { changed: boolean; processed: boolean; hold: boolean; retry?: boolean } {
  const { api, state, remote, main, dryRun } = options;
  let prepared;
  let retained = false;
  try {
    if (!stack.every((pull) => ready(api, pull))) {
      console.log(`#${root.number}: stack has an unverified or held owning ticket`);
      return { changed: false, processed: false, hold: true };
    }
    prepared = prepareStack(state, remote, main, parent, stack);
    if (dryRun) {
      console.log(`#${root.number}: stack can be rebased onto ${main}`);
      return { changed: false, processed: false, hold: true };
    }
    if (!stack.every((pull) => confirmed(api, pull)) || !sameMain(remote, main, prepared.repo))
      throw new StackChanged('stack or main changed before update');
    const intent: Intent = {
      origin,
      root: root.number,
      main,
      repo: prepared.repo,
      updates: prepared.updates,
      retryAt: 0,
      attempts: 0,
    };
    for (const pull of stack) if (pull.base.ref !== 'main') receipt.seenNonMain[pull.number] = pull.base.ref;
    receipt.intents.push(intent);
    retained = true;
    record(path, receipt);
    try {
      pushStack(prepared.repo, remote, prepared.updates);
    } catch {
      let outcome: ReturnType<typeof remoteHeads>['state'] | undefined;
      try {
        outcome = remoteHeads(remote, intent).state;
      } catch {
        // A later pass must verify the remote outcome.
      }
      if (outcome !== 'next') {
        intent.attempts++;
        intent.retryAt = Date.now() + delay(intent.attempts);
        record(path, receipt);
        if (outcome === 'changed') notify(api, receipt, path, root, parent, 'the branch update was rejected');
        else console.log(`#${root.number}: pending branch update will be checked again`);
        return { changed: false, processed: false, hold: true };
      }
    }
    console.log(`#${root.number}: rebased ${stack.length} PR(s) onto main ${main}`);
    return { changed: true, processed: false, hold: true };
  } catch (error) {
    if (error instanceof RestackConflict) {
      if (!dryRun) notify(api, receipt, path, error.pull, parent, 'a rebase conflict needs resolution');
      console.log(`#${error.pull.number}: restack has a conflict`);
      return { changed: false, processed: false, hold: true, retry: true };
    }
    if (error instanceof AlreadyReconciled) {
      if (!stack.every((pull) => confirmed(api, pull))) {
        console.log(`#${root.number}: reconciled stack changed during verification`);
        return { changed: false, processed: false, hold: true, retry: true };
      }
      console.log(`#${root.number}: parent merge is already in the PR head`);
      return { changed: false, processed: true, hold: false };
    }
    if (error instanceof StackChanged) {
      console.log(`#${root.number}: restack deferred: ${error.message}`);
      return { changed: false, processed: false, hold: true, retry: true };
    }
    throw error;
  } finally {
    if (!retained) prepared?.dispose();
  }
}

function readReceipt(path: string): Receipt {
  const saved = existsSync(path) ? (JSON.parse(readFileSync(path, 'utf8')) as Partial<Receipt>) : {};
  return {
    processed: [],
    notified: [],
    pending: {},
    seenNonMain: {},
    parents: {},
    unresolved: {},
    failures: {},
    intents: [],
    ...saved,
  };
}

export function reconcileStacks(options: Options) {
  const { open, api, state, dryRun } = options;
  const path = join(state, 'restack-receipts.json');
  const receipt = readReceipt(path);
  const held = new Set<number>();
  let changed = recoverIntents(options, receipt, path, held);
  const history = api.origins(open.filter((pull) => pull.base.ref === 'main').map((pull) => pull.number));
  for (const root of open) {
    if (
      held.has(root.number) ||
      receipt.intents.some((intent) => intent.updates.some(({ pull }) => pull.number === root.number))
    )
      continue;
    if (root.base.ref !== 'main') {
      if (!dryRun && receipt.seenNonMain[root.number] !== root.base.ref) {
        receipt.seenNonMain[root.number] = root.base.ref;
        record(path, receipt);
      }
      if (!open.some((pull) => pull.head.ref === root.base.ref)) {
        holdTree(root, open, held);
        console.log(
          `#${root.number}: waiting for GitHub to retarget the PR to main; automatic base changes are disabled`,
        );
      }
      continue;
    }
    const origin = history.get(root.number);
    if (!origin) {
      if (receipt.pending[root.number] || receipt.seenNonMain[root.number]) holdTree(root, open, held);
      continue;
    }
    const pending = receipt.pending[root.number];
    if (pending && pending.id !== origin.id && origin.createdAt <= pending.createdAt) {
      holdTree(root, open, held);
      continue;
    }
    if (receipt.processed.includes(origin.id)) {
      if (receipt.seenNonMain[root.number]) holdTree(root, open, held);
      continue;
    }
    if (!dryRun) {
      receipt.pending[root.number] = origin;
      record(path, receipt);
    }
    holdTree(root, open, held);
    if (origin.currentRefName !== 'main' || origin.previousRefName === 'main') continue;
    if ((receipt.unresolved[origin.id]?.retryAt ?? 0) > Date.now()) {
      console.log(`#${root.number}: waiting to retry the merged parent lookup`);
      continue;
    }
    let parent;
    try {
      parent = open.some((pull) => pull.head.ref === origin.previousRefName)
        ? undefined
        : (receipt.parents[origin.id] ?? parentFor(origin, open, api));
    } catch {
      console.log(`#${root.number}: merged parent lookup failed`);
    }
    if (!parent) {
      console.log(`#${root.number}: merged parent is unresolved`);
      if (!dryRun) {
        const attempts = (receipt.unresolved[origin.id]?.attempts ?? 0) + 1;
        receipt.unresolved[origin.id] = { attempts, retryAt: Date.now() + delay(attempts) };
        record(path, receipt);
      }
      continue;
    }
    if (!dryRun && (!receipt.parents[origin.id] || receipt.unresolved[origin.id])) {
      receipt.parents[origin.id] = parent;
      delete receipt.unresolved[origin.id];
      record(path, receipt);
    }
    const stack = descendants(root, open, api.repo);
    if (!stack) {
      console.log(`#${root.number}: stack contains a draft, held, or invalid descendant`);
      continue;
    }
    if (retryDelayed(receipt.failures, origin.id, options.main, parent, stack)) {
      console.log(`#${root.number}: waiting to retry an unchanged failed stack`);
      continue;
    }
    const result = processStack(options, root, parent, stack, origin, receipt, path);
    if (!dryRun && recordAttempt(receipt.failures, origin.id, options.main, parent, stack, Boolean(result.retry)))
      record(path, receipt);
    changed ||= result.changed;
    if (!result.hold) for (const pull of stack) held.delete(pull.number);
    if (result.processed && !dryRun) {
      receipt.processed.push(origin.id);
      delete receipt.pending[root.number];
      delete receipt.seenNonMain[root.number];
      delete receipt.parents[origin.id];
      record(path, receipt);
    }
  }
  return { changed, held };
}
