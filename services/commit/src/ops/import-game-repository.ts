import { AppNotInstalledError } from '../auth/app.js';
import { CopyRefusedError, CopyTooLargeError } from '../copy-history.js';
import { GitHubRequestError } from '../github-request.js';
import { readHead, readPublicRepository } from '../public-repositories.js';
import type { CommitResult, GitHubRequest } from '../types.js';
import type { OperationContext } from './context.js';
import { createGameRepository, NOT_SET_UP, refuse, type Refusal, type Upstream } from './create-game-repository.js';
import type { ExtractCommitOp } from './operation-types.js';

const NO_ACCESS =
  'The game was copied, but this studio can’t give its agent account access to the copy. Whoever runs it has to allow that on GitHub. Then import the game again.';

const TOO_LARGE = 'This repository is too large to import.';

/** Only another original would help, so nobody who runs the studio is called. */
const refuseOriginal = (detail: string): Refusal => ({ ...refuse(detail), original: true });

const statusOf = (error: unknown) => (error instanceof GitHubRequestError ? error.status : undefined);

/** The newest commit of a public repository, or why it cannot be copied. */
async function readUpstream(request: GitHubRequest, repository: string): Promise<Upstream | Refusal> {
  const found = await readPublicRepository(request, repository);
  if (!found) return refuseOriginal('GitHub shows no public repository with this name.');
  if (found.tooLarge) return refuseOriginal(TOO_LARGE);
  const [owner, name] = found.repository.split('/') as [string, string];
  const sha = await readHead(request, found);
  return sha === undefined ? refuseOriginal('This repository is empty.') : { owner, name, sha };
}

/** Lets the agent account push to the copy. GitHub invites an account from outside, which the API then accepts. */
async function inviteAgent(
  context: OperationContext,
  at: { owner: string; name: string },
): Promise<Refusal | undefined> {
  const username = context.builderBotLogin;
  if (username.toLowerCase() === at.owner.toLowerCase()) return undefined;
  const github = await context.app.forOwner(at.owner);
  const request = github.accountType === 'Organization' ? github.request : context.ownRepositories?.asUser;
  if (!request) return refuse(NO_ACCESS, 'OGM_REPOSITORY_CREATE_TOKEN is not set');
  try {
    const route = 'PUT /repos/{owner}/{repo}/collaborators/{username}';
    await request(route, { owner: at.owner, repo: at.name, username, permission: 'push' });
    return undefined;
  } catch (error) {
    const status = statusOf(error);
    if (![403, 404, 422].includes(status ?? 0)) throw error;
    return refuse(NO_ACCESS, `GitHub refused to invite the agent account (${status})`);
  }
}

/**
 * Copies a public game from GitHub into a private repository of its own and lets the agent account work there (#4030).
 * GitHub's own fork is no way to do it: the App can only fork from accounts it is installed on, and a fork of a public
 * repository is public. Asked again, it goes on where it stopped.
 */
export async function importGameRepository(
  op: ExtractCommitOp<'create_game'>,
  repository: string,
  context: OperationContext,
): Promise<CommitResult> {
  const own = context.ownRepositories;
  if (!own) return refuse('this service cannot make game repositories');
  try {
    const stored = await own.records.read(op.gameId);
    const owner = stored?.owner ?? (await context.repos.resolve(op.gameId)).owner;
    const { request } = await context.app.forOwner(owner);
    /* A finished copy stays as it is, also when its original is gone. */
    const upstream = stored?.sha === undefined ? await readUpstream(request, repository) : undefined;
    if (upstream && 'ok' in upstream) return upstream;
    const result = await createGameRepository(op, context, upstream);
    if (!result.ok || !result.repository) return result;
    return (await inviteAgent(context, result.repository)) ?? result;
  } catch (error) {
    if (error instanceof AppNotInstalledError) return refuse(NOT_SET_UP, 'the GitHub App is not installed');
    if (error instanceof CopyTooLargeError) return refuseOriginal(TOO_LARGE);
    if (error instanceof CopyRefusedError)
      return refuse(NOT_SET_UP, 'the GitHub App may not write the files of the copy');
    if (statusOf(error) === 403) return refuse(NOT_SET_UP, 'GitHub refused the App (403)');
    throw error;
  }
}
