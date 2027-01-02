import { importRepositoryName, RepositorySearchAnswer, type ImportableRepository } from '@ogm/contracts';

import { commitService } from '../app/commit-service.js';
import { HttpError } from '../app/errors.js';
import type { AppDeps } from '../app/types.js';

const MIN_LETTERS = 3;

const unavailable = () =>
  new HttpError(503, 'github_unavailable', 'GitHub can’t be reached right now. Try again in a few minutes.');

export const searchBusy = (retryAfterSec: number) =>
  new HttpError(429, 'github_busy', 'Too many searches right now. Wait a moment and try again.', { retryAfterSec });

/** Asks the commit service, which holds the GitHub credentials. It answers with public repositories only. */
async function askGitHub(deps: AppDeps, query: { repository: string } | { text: string }) {
  const commit = commitService(deps);
  if (!commit) throw unavailable();
  let response: Response;
  let body: unknown;
  try {
    response = await fetch(`${commit.baseUrl}/internal/public-repositories`, {
      method: 'POST',
      headers: { authorization: `Bearer ${commit.token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ owner: deps.config.instanceRepo.owner, ...query }),
      signal: AbortSignal.timeout(15_000),
    });
    body = await response.json();
  } catch {
    throw unavailable();
  }
  if (response.status === 429) {
    const { retryAfterSec } = body as { retryAfterSec?: unknown };
    throw searchBusy(typeof retryAfterSec === 'number' ? retryAfterSec : 60);
  }
  const answer = RepositorySearchAnswer.safeParse(body);
  if (!response.ok || !answer.success) throw unavailable();
  return answer.data.repositories;
}

/** What the person means: one repository by its name or link, or words to search for. */
export function repositoryQuery(typed: string): { repository: string } | { text: string } {
  const text = typed.trim();
  const repository = importRepositoryName(text);
  if (repository) return { repository };
  if (/:\/\/|^(?:www\.)?github\.com/iu.test(text))
    throw new HttpError(422, 'repository_link_invalid', 'This link is not a GitHub repository.');
  if (text.replace(/[^\p{L}\p{N}]/gu, '').length < MIN_LETTERS)
    throw new HttpError(422, 'repository_query_short', `Type at least ${MIN_LETTERS} letters.`);
  return { text };
}

export const findRepositories = (deps: AppDeps, typed: string) => askGitHub(deps, repositoryQuery(typed));

/** The chosen repository as GitHub has it, or why it cannot be imported. */
export async function requireImportable(deps: AppDeps, repository: string): Promise<ImportableRepository> {
  const [found] = await askGitHub(deps, { repository });
  if (!found) throw new HttpError(404, 'repository_not_found', 'GitHub shows no public repository with this name.');
  if (found.tooLarge) throw new HttpError(422, 'repository_too_large', 'This repository is too large to import.');
  if (found.empty) throw new HttpError(422, 'repository_empty', 'This repository is empty.');
  return found;
}
