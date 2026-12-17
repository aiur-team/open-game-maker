import { join } from 'node:path';
import { git, readApprovals } from './approved-decisions.js';
import { CommandError } from './command.js';
import { reviewScreenLocks, type ScreenLock } from './review-approval-evidence.js';

const openGames = 'its-everdred/open-games';
const slugPattern = /^[a-z0-9][a-z0-9-]*$/u;
type Read = (...args: string[]) => Promise<string>;
type Target = { ticket: string; game?: string; pr?: string | number; identifiers: string[] };

function gamesWithLocks(root: string, ref: string) {
  let paths: string;
  try {
    paths = git(root, [
      'grep',
      '-l',
      '-z',
      '-F',
      '"approved_state"',
      ref,
      '--',
      'games/*/docs/decisions.json',
      'docs/*/decisions.json',
    ]);
  } catch (error) {
    if ((error as { status?: number }).status === 1) return [];
    throw error;
  }
  return [
    ...new Set(
      paths
        .split('\0')
        .flatMap(
          (path) =>
            /:(?:games\/([^/]+)\/docs|docs\/([^/]+))\/decisions\.json$/u.exec(path)?.slice(1).filter(Boolean) ?? [],
        ),
    ),
  ];
}

function openGamesPull(repository: string, pull: Target['pr']) {
  if (repository === openGames && (typeof pull === 'number' || /^[1-9]\d*$/u.test(pull ?? ''))) return String(pull);
  return /^https:\/\/github\.com\/its-everdred\/open-games\/pull\/([1-9]\d*)\/?$/u.exec(String(pull ?? ''))?.[1];
}

async function pullTarget(read: Read, pr: string | undefined) {
  if (!pr) return { paths: undefined, head: undefined };
  const endpoint = `repos/${openGames}/pulls/${pr}`;
  const pull = JSON.parse(await read(endpoint)) as { changed_files?: number; head?: { sha?: string } };
  const paths = (await read('--paginate', `${endpoint}/files?per_page=100`, '--jq', '.[].filename | tojson'))
    .split('\n')
    .filter(Boolean)
    .map((line) => JSON.parse(line) as string);
  if (paths.length !== pull.changed_files || !pull.head?.sha || paths.some((path) => typeof path !== 'string'))
    throw new CommandError('cannot verify all changed game paths on the linked PR');
  return { paths, head: pull.head.sha };
}

/** Use the host's integration ref, never an inventory or game path provided by a staged card. */
export async function stagedReviewTarget(root: string, repository: string, target: Target, read: Read) {
  const ref = git(root, ['rev-parse', '--verify', 'origin/main^{commit}']).trim();
  const locked = gamesWithLocks(root, ref);
  if (!locked.length) return { locks: [], head: undefined };
  const issue = JSON.parse(await read(`repos/${repository}/issues/${target.ticket}`)) as {
    labels?: { name?: string }[];
  };
  if (!Array.isArray(issue.labels)) throw new CommandError('cannot verify the review ticket labels');
  const { paths, head } = await pullTarget(read, openGamesPull(repository, target.pr));
  const gameLabels = issue.labels.flatMap(({ name }) => (name?.startsWith('game:') ? [name.slice(5)] : []));
  const changedGames = (paths ?? []).flatMap((file) => /^games\/([^/]+)\//u.exec(file)?.[1] ?? []);
  const games = new Set(
    [...gameLabels, ...changedGames, ...(target.game ? [target.game] : [])].filter((slug) => slugPattern.test(slug)),
  );
  const issueUrl = `https://github.com/${repository}/issues/${target.ticket}`;
  const locks: ScreenLock[] = locked.flatMap((slug) => {
    const game = join(root, 'games', slug);
    const ownsLock = readApprovals(root, game, ref).some(
      ({ approved_state, answer_source }) =>
        approved_state && (answer_source === issueUrl || answer_source?.startsWith(`${issueUrl}#issuecomment-`)),
    );
    return games.has(slug) || ownsLock
      ? reviewScreenLocks(root, game, target.ticket, target.identifiers, paths, ref)
      : [];
  });
  return { locks, head };
}
