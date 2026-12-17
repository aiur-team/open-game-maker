import { execFileSync } from 'node:child_process';
import { env } from 'node:process';

import type { Pull } from './core-batch-github.ts';
import { finalContains } from './restack-git.ts';
import type { Update } from './restack-git.ts';

export type Attempt = { main: string; repo: string; updates: Update[] };

export function remoteHeads(remote: string, intent: Attempt & { prior?: Attempt[] }) {
  const attempts = [intent, ...(intent.prior ?? [])];
  const refs = [
    ...new Set(attempts.flatMap((attempt) => attempt.updates.map(({ pull }) => `refs/heads/${pull.head.ref}`))),
  ];
  const output = execFileSync(
    'git',
    ['-c', 'credential.helper=!gh auth git-credential', 'ls-remote', '--refs', '--', remote, ...refs],
    {
      encoding: 'utf8',
      timeout: 60_000,
      env: { ...env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1', GIT_TERMINAL_PROMPT: '0' },
    },
  );
  const heads = new Map(
    output
      .trim()
      .split('\n')
      .filter(Boolean)
      .map((line) => {
        const [sha, ref] = line.split(/\s+/);
        return [ref, sha];
      }),
  );
  for (const attempt of attempts)
    if (attempt.updates.every(({ pull, next }) => heads.get(`refs/heads/${pull.head.ref}`) === next))
      return { state: 'next' as const, attempt, heads };
  if (intent.updates.every(({ pull }) => heads.get(`refs/heads/${pull.head.ref}`) === pull.head.sha))
    return { state: 'old' as const, heads };
  return { state: 'changed' as const, heads };
}

export const owned = (pull: Pull, repo: string) =>
  pull.head.repo?.full_name.toLowerCase() === repo.toLowerCase() &&
  pull.base.repo.full_name.toLowerCase() === repo.toLowerCase();

export const active = (pull: Pull) =>
  !pull.draft &&
  !pull.labels.some(
    ({ name }) =>
      name === 'hold-for-look' || name.startsWith('hold:') || /^(agent|pc):(paused|parked|rework)$/.test(name),
  );

function sameSnapshot(current: Pull, expected: Pull, repo: string) {
  return (
    current.state === 'open' &&
    owned(current, repo) &&
    current.head.ref === expected.head.ref &&
    current.head.sha === expected.head.sha &&
    current.base.ref === expected.base.ref &&
    current.base.sha === expected.base.sha
  );
}

export const unchanged = (current: Pull, expected: Pull, repo: string) =>
  active(current) && sameSnapshot(current, expected, repo);

export function ready(api: { ready: (pull: Pull) => boolean }, pull: Pull) {
  try {
    return api.ready(pull);
  } catch {
    return false;
  }
}

export function confirmed(
  api: { repo: string; pull: (number: number) => Pull; ready: (pull: Pull) => boolean },
  pull: Pull,
) {
  try {
    const current = api.pull(pull.number);
    return unchanged(current, pull, api.repo) && ready(api, current);
  } catch {
    return false;
  }
}

export function rememberBases(seen: Record<number, string>, updates: Update[], open: Pull[]) {
  for (const { pull } of updates) {
    if (pull.base.ref !== 'main' && open.some((entry) => entry.number === pull.number))
      seen[pull.number] ??= pull.base.ref;
  }
}

export function changedByUser(
  intent: Attempt & { prior?: Attempt[] },
  heads: Map<string, string>,
  options: { open: Pull[]; api: { repo: string; pull: (number: number) => Pull } },
) {
  const attempts = [intent, ...(intent.prior ?? [])];
  const hasNewHead = intent.updates.some(({ pull }) => {
    const head = heads.get(`refs/heads/${pull.head.ref}`);
    return (
      head &&
      head !== pull.head.sha &&
      attempts.every((attempt) =>
        attempt.updates.every((update) => update.pull.head.ref !== pull.head.ref || update.next !== head),
      )
    );
  });
  return (
    hasNewHead &&
    intent.updates.every(({ pull }) => {
      const current = options.open.find((entry) => entry.number === pull.number);
      return (
        current &&
        current.head.ref === pull.head.ref &&
        heads.get(`refs/heads/${pull.head.ref}`) === current.head.sha &&
        unchanged(options.api.pull(pull.number), current, options.api.repo)
      );
    })
  );
}

export function visible(attempt: Attempt, open: Pull[], repo: string) {
  return attempt.updates.every(({ pull, next }) => {
    const current = open.find((entry) => entry.number === pull.number);
    const parent = attempt.updates.find((entry) => entry.pull.head.ref === pull.base.ref);
    return (
      current &&
      current.state === 'open' &&
      owned(current, repo) &&
      current.head.ref === pull.head.ref &&
      current.head.sha === next &&
      current.base.ref === pull.base.ref &&
      (!parent || current.base.sha === parent.next)
    );
  });
}

export function completedWithClosed(
  attempts: Attempt[],
  heads: Map<string, string>,
  open: Pull[],
  api: { repo: string; pull: (number: number) => Pull },
  remote: string,
) {
  const original = new Map<number, Pull>();
  for (const attempt of attempts)
    for (const { pull } of attempt.updates) {
      const previous = original.get(pull.number);
      if (previous && (previous.head.ref !== pull.head.ref || previous.head.sha !== pull.head.sha)) return;
      original.set(pull.number, pull);
    }
  const pulls = [...original.values()];
  const allOpen = pulls.every((pull) => open.some((current) => current.number === pull.number));
  if (
    allOpen &&
    !attempts.some(
      (attempt) =>
        attempt.updates.every(({ pull, next }) => heads.get(`refs/heads/${pull.head.ref}`) === next) &&
        attempt.updates.some(
          ({ pull }) => open.find((entry) => entry.number === pull.number)?.base.ref !== pull.base.ref,
        ),
    )
  )
    return;
  const actual = new Map<number, Pull>();
  for (const pull of pulls) {
    const listed = open.find((current) => current.number === pull.number);
    const fresh = api.pull(pull.number);
    const branch = heads.get(`refs/heads/${pull.head.ref}`);
    if (listed) {
      if (!sameSnapshot(fresh, listed, api.repo) || branch !== listed.head.sha || listed.head.ref !== pull.head.ref)
        return;
    } else if (fresh.state !== 'closed' || !owned(fresh, api.repo) || fresh.head.ref !== pull.head.ref) return;
    actual.set(pull.number, fresh);
  }
  const matches = (attempt: Attempt, ancestry: boolean) =>
    attempt.updates.every(({ pull, next }) => {
      const fresh = actual.get(pull.number);
      if (!fresh) return false;
      if (fresh.state === 'open')
        return (
          fresh.head.sha === next ||
          (ancestry && finalContains(attempts[0].repo, remote, pull.number, fresh.head.sha, next))
        );
      const branch = heads.get(`refs/heads/${pull.head.ref}`);
      return (
        (branch === undefined || branch === fresh.head.sha) &&
        (fresh.head.sha === next ||
          (ancestry && finalContains(attempts[0].repo, remote, pull.number, fresh.head.sha, next)))
      );
    });
  if (attempts.some((attempt) => matches(attempt, false))) return 'completed';
  if (pulls.every((pull) => actual.get(pull.number)?.head.sha === pull.head.sha)) {
    if (
      attempts.every((attempt) =>
        attempt.updates.some(({ pull }) => heads.get(`refs/heads/${pull.head.ref}`) !== pull.head.sha),
      )
    )
      return 'obsolete';
    const root = attempts[0].updates[0]?.pull;
    if (
      root &&
      actual.get(root.number)?.state === 'open' &&
      pulls.every((pull) => heads.get(`refs/heads/${pull.head.ref}`) === pull.head.sha) &&
      attempts.every((attempt) =>
        attempt.updates.some(
          ({ pull }) =>
            pull.number === root.number && pull.head.ref === root.head.ref && pull.head.sha === root.head.sha,
        ),
      )
    )
      return 'replaceable';
  }
  if (attempts.some((attempt) => matches(attempt, true))) return 'completed';
}
