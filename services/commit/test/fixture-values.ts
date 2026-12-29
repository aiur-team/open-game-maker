import { GitHubRequestError } from '../src/github-request.js';
import type { FixtureTreeEntry } from './fixture-repository.js';

/* How the fixture repository reads a request's parameters and answers what it does not have. */

export function notFound(message: string): never {
  throw new GitHubRequestError(message, 404);
}

export function unprocessable(message: string): never {
  throw new GitHubRequestError(message, 422);
}

export function text(value: unknown): string {
  if (typeof value !== 'string') throw new GitHubRequestError('fixture: expected a string parameter', 400);
  return value;
}

export function entriesOf(value: unknown): FixtureTreeEntry[] {
  if (!Array.isArray(value)) throw new GitHubRequestError('fixture: expected tree entries', 400);
  return value as FixtureTreeEntry[];
}
