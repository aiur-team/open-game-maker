import type { Principal } from '@ogm/contracts';
import { schema } from '@ogm/db';

import { aiurOff } from '../app/aiur-switch.js';
import type { AppDeps } from '../app/types.js';
import { isCommandOwner } from '../commands/owner.js';
import { listCurrentGameEditorGames } from '../games/authorize.js';
import type { GameRow } from '../games/games.js';
import { isReviewAdmin } from '../games/review-admin.js';
import { logIncomplete, sourceError } from '../worker-progress/incomplete-log.js';
import type { OpenPull, PullsSnapshot, TicketRef } from '../worker-progress/open-pulls.js';
import { latestReport } from '../worker-progress/reports.js';
import { belongsToGame, ticketScope } from '../worker-progress/scope.js';
import type { Repository, TrackerTicket } from '../worker-progress/tracker.js';
import { boardState, ticketRepo } from '../worker-progress/work-view.js';

type User = Extract<Principal, { kind: 'user' }>;
type Scope = ReturnType<typeof ticketScope>;
// How far each stage is, within progress.md's limits: 50 while untested, 80 in review, 100 only for what is live, which
// is a finished task and not in this list.
const STAGE = { draft: 20, testing: 40, red: 50, conflicting: 50, green: 80, merged: 90 } as const;
type Stage = keyof typeof STAGE;

export type OpenWork = {
  /** `core` for the app's own work. */
  gameId: string;
  gameTitle: string;
  kind: 'ticket' | 'pull';
  number: string;
  /** The ticket whose window opens; null when there is none. */
  ticket: string | null;
  title: string;
  /** A pull request's stage, else the ticket's lane, else `open`. */
  state: string;
  percent: number;
};
type Reads = { tickets: TrackerTicket[]; pulls: PullsSnapshot['pulls']; merged: TicketRef[]; failed?: string };

const nameOf = (repo: Repository) => `${repo.owner}/${repo.name}`.toLowerCase();
const refKey = ({ repo, issue }: TicketRef) => `${repo}#${issue}`;

function pullStage({ draft, conflicting, checks }: OpenPull): Stage {
  if (draft) return 'draft';
  if (conflicting) return 'conflicting';
  return checks === 'failed' ? 'red' : checks === 'passed' ? 'green' : 'testing';
}

/** What a pull request does, without a commit prefix such as `feat(hud):`. */
function concise(title: string): string {
  const text = title.replace(/^[a-z]+(?:\([^)]*\))?!?:\s+/u, '');
  return text.charAt(0).toUpperCase() + text.slice(1);
}

async function readRepos(deps: AppDeps, tickets: Repository, own?: Repository): Promise<Reads> {
  const { trackerTickets, openPulls } = deps.registry;
  const repos = [...(own && nameOf(own) !== nameOf(tickets) ? [own] : []), tickets];
  const missing = () => Promise.reject(new Error('unconnected'));
  const [listed, ...pulls] = await Promise.allSettled([
    trackerTickets ? trackerTickets(tickets, 'open') : missing(),
    ...repos.map((repo) => (openPulls ? openPulls(repo) : missing())),
  ]);
  const error = [listed, ...pulls].find((read) => read.status === 'rejected');
  const stale = [listed, ...pulls].some((read) => read.status === 'fulfilled' && read.value.stale);
  const read = pulls.flatMap((result) => (result.status === 'fulfilled' ? [result.value] : []));
  return {
    tickets: listed.status === 'fulfilled' ? listed.value.tickets : [],
    pulls: read.flatMap((snapshot) => snapshot.pulls),
    merged: read.flatMap((snapshot) => snapshot.merged),
    ...(error ? { failed: sourceError(error.reason) } : stale ? { failed: 'stale' } : {}),
  };
}

/** The rows for tickets and pull requests that are known to belong together, the pull requests first. */
function rows(
  deps: AppDeps,
  owner: { gameId: string; gameTitle: string },
  repo: string,
  slugs: ReadonlySet<string>,
  tickets: TrackerTicket[],
  pulls: OpenPull[],
  closed: TicketRef[],
): OpenWork[] {
  // GitHub lists the newest first, so a ticket's first pull request is the one being worked on.
  const newest = new Map<string, OpenPull>();
  for (const pull of pulls) for (const ref of pull.refs) if (!newest.has(refKey(ref))) newest.set(refKey(ref), pull);
  const done = new Set(closed.map(refKey));
  const open = new Set(tickets.map(({ ticket }) => ticket));
  return [
    ...pulls.map((pull): OpenWork => {
      const state = pullStage(pull);
      const ticket = pull.refs.find((ref) => ref.repo === repo && open.has(String(ref.issue)));
      return {
        ...owner,
        kind: 'pull',
        number: String(pull.number),
        ticket: ticket ? String(ticket.issue) : null,
        title: concise(pull.title),
        state,
        percent: STAGE[state],
      };
    }),
    ...tickets.map(({ ticket, title, labels }): OpenWork => {
      const ref = { repo, issue: Number(ticket) };
      const pull = newest.get(refKey(ref));
      const lane = boardState({ state: 'open' }, labels, slugs);
      // A ticket that was opened again after its merge is at the lane it is in now.
      const merged = done.has(refKey(ref)) && (lane === null || lane === 'merging');
      const stage = pull ? pullStage(pull) : merged ? 'merged' : undefined;
      // What waits on the creator says so, whatever its pull request does.
      const state = lane === 'human-review' ? lane : (stage ?? lane ?? 'open');
      const percent = stage ? STAGE[stage] : Math.min(latestReport(deps.db, ref)?.percent ?? 0, 99);
      return { ...owner, kind: 'ticket', number: ticket, ticket, title, state, percent };
    }),
  ];
}

const gameLabels = (labels: string[]) => labels.filter((label) => label.startsWith('game:'));

/** A pull request is a game's by its own label, else by a ticket that it names. */
function pullOfGame(pull: OpenPull, scope: Scope, repo: string, tickets: ReadonlySet<string>): boolean {
  const labels = gameLabels(pull.labels);
  if (labels.length) return labels.length === 1 && scope.slugs.has(labels[0]!.slice(5));
  return pull.refs.some(
    (ref) => ref.repo === repo && (tickets.has(String(ref.issue)) || scope.owned.has(String(ref.issue))),
  );
}

type Listed = { work: OpenWork[]; failed?: string };

async function gameWork(deps: AppDeps, game: GameRow): Promise<Listed> {
  const repo = ticketRepo(deps, game);
  if (!repo || !game.slug) return { work: [] };
  // A game in its own repository has its pull requests there, and all of them are the game's.
  const own = game.githubPath === '' ? { owner: game.githubOwner!, name: game.githubRepo! } : undefined;
  const name = nameOf(repo);
  const scope = ticketScope(deps.db, game.id, game.slug, name);
  const { tickets: listed, pulls, merged, failed } = await readRepos(deps, repo, own);
  const tickets = listed.filter((ticket) => belongsToGame(ticket, scope));
  const mine = new Set(tickets.map(({ ticket }) => ticket));
  const owned = pulls.filter((pull) => (own && pull.repo === nameOf(own)) || pullOfGame(pull, scope, name, mine));
  const owner = { gameId: game.id, gameTitle: game.title };
  return { work: rows(deps, owner, name, scope.slugs, tickets, owned, merged), ...(failed ? { failed } : {}) };
}

/** The app's own open work: what its repository holds that belongs to no game. */
async function coreWork(deps: AppDeps, user: User): Promise<Listed> {
  const repo = deps.config.coreRepo;
  if (!repo) return { work: [] };
  const name = nameOf(repo);
  const scopes = deps.db
    .select()
    .from(schema.games)
    .all()
    .filter(
      (game) => game.githubOwner && game.githubRepo && `${game.githubOwner}/${game.githubRepo}`.toLowerCase() === name,
    )
    .map((game) => ticketScope(deps.db, game.id, game.slug ?? '', name));
  const { tickets: listed, pulls, merged, failed } = await readRepos(deps, repo);
  const ofGame = (ticket: TrackerTicket) =>
    gameLabels(ticket.labels).length > 0 || scopes.some((scope) => belongsToGame(ticket, scope));
  const games = new Set(listed.filter(ofGame).map(({ ticket }) => ticket));
  const own = pulls.filter(
    (pull) => !gameLabels(pull.labels).length && !scopes.some((scope) => pullOfGame(pull, scope, name, games)),
  );
  const owner = { gameId: 'core', gameTitle: 'Open Game Maker' };
  const work = rows(
    deps,
    owner,
    name,
    new Set(),
    listed.filter((ticket) => !games.has(ticket.ticket)),
    own,
    merged,
  );
  // An app ticket's window reads aiur (commands/core.ts), for those who may answer its Commands.
  const opens = !aiurOff(deps) && isCommandOwner(deps, user);
  return { work: opens ? work : work.map((row) => ({ ...row, ticket: null })), ...(failed ? { failed } : {}) };
}

/**
 * Every open ticket and pull request of the games this person may edit now, and the app's own for an administrator
 * (#4028). Nobody else gets any, and nothing is read for them. `stale` when some of it could not be read.
 */
export async function listOpenWork(deps: AppDeps, user: User): Promise<{ work: OpenWork[]; stale: boolean }> {
  const games = listCurrentGameEditorGames(deps, user);
  const lists = await Promise.all([
    ...games.map(async (game) => ({ id: game.id, ...(await gameWork(deps, game)) })),
    ...(isReviewAdmin(deps, user) ? [coreWork(deps, user).then((core) => ({ id: 'core', ...core }))] : []),
  ]);
  for (const { id, failed } of lists)
    logIncomplete(deps.log, id, failed ? { tracker: failed } : {}, 'open_work_incomplete');
  return { work: lists.flatMap(({ work }) => work), stale: lists.some(({ failed }) => failed !== undefined) };
}
