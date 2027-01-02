import { gameFolder, ROOT_GAME_PATH } from '@ogm/contracts';

import type { RepoProvisioner } from '../app/registry.js';

export type { RepoProvisioner } from '../app/registry.js';

type ProvisionInput = Parameters<RepoProvisioner['provision']>[0];
export type ProvisionedRepo = Awaited<ReturnType<RepoProvisioner['provision']>>;

export class NullRepoProvisioner implements RepoProvisioner {
  readonly calls: ProvisionInput[] = [];
  readonly #owner: string;
  readonly #repo: string;

  constructor(instanceRepo: { owner: string; name: string } = { owner: 'instance', name: 'games' }) {
    this.#owner = instanceRepo.owner;
    this.#repo = instanceRepo.name;
  }

  async provision(game: ProvisionInput): Promise<ProvisionedRepo> {
    this.calls.push(game);
    const path = gameFolder(game.slug);
    const owner = this.#owner;
    const repo = this.#repo;
    return {
      owner,
      repo,
      url: `https://github.com/${owner}/${repo}`,
      path,
      sha: '0'.repeat(40),
    };
  }
}

// Provisioning adds `games/<slug>/` to the instance repository and merges it as the bot, or, with `ownRepository`, the
// commit service makes the game a private repository. Neither needs a per-creator GitHub account.
export class GitHubRateLimitError extends Error {}
export class ProvisioningOutcomeUnknownError extends Error {}
/** An import that is still being copied. Asked again, the commit service finishes it or gives the finished copy. */
export class CopyRunningError extends Error {}
/** An import's copy failed after everyone had stopped waiting. Asked again, the commit service starts over. */
export class CopyStoppedError extends Error {}
// The commit service answered and refused; its status and error code tell a retry apart from a missing permission.
export class ProvisioningRefusedError extends Error {
  constructor(
    readonly status: number,
    readonly code: string | undefined,
    /** Why an import was refused, in words for the person who asked. */
    readonly reason?: string,
    /** An import was refused for what its original is, which nobody here can mend. */
    readonly original = false,
  ) {
    super(`commit service refused create_game (${status}${code ? ` ${code}` : ''})`);
  }
}

export class CommitServiceRepoProvisioner implements RepoProvisioner {
  readonly #baseUrl: string;
  readonly #token: string;
  readonly #templateRef: string;
  readonly #instanceRepo: { owner: string; name: string };
  readonly #fetch: typeof fetch;

  constructor(input: {
    baseUrl: string;
    token: string;
    instanceRepo: { owner: string; name: string };
    templateRef?: string;
    fetch?: typeof fetch;
  }) {
    this.#baseUrl = input.baseUrl.replace(/\/$/, '');
    this.#token = input.token;
    this.#instanceRepo = input.instanceRepo;
    this.#templateRef = input.templateRef ?? 'game-2d@1';
    this.#fetch = input.fetch ?? fetch;
  }

  async provision(game: ProvisionInput): Promise<ProvisionedRepo> {
    let response: Response;
    try {
      response = await this.#fetch(`${this.#baseUrl}/internal/commit`, {
        method: 'POST',
        headers: { authorization: `Bearer ${this.#token}`, 'content-type': 'application/json' },
        body: JSON.stringify({
          kind: 'create_game',
          gameId: game.id,
          slug: game.slug,
          visibility: game.visibility,
          templateRef: this.#templateRef,
          ...(game.ownRepository ? { ownRepository: true } : {}),
          ...(game.importFrom ? { importFrom: game.importFrom } : {}),
        }),
        // A new vendored core set can require downloading its archives and resolving the lockfile before merge.
        signal: AbortSignal.timeout(180_000),
      });
    } catch (error) {
      if (game.importFrom && (error as Error).name === 'TimeoutError')
        throw new CopyRunningError('the copy takes longer than this request', { cause: error });
      throw new ProvisioningOutcomeUnknownError('commit outcome is unknown', { cause: error });
    }
    const result = (await response.json().catch(() => null)) as {
      ok?: boolean;
      error?: unknown;
      sha?: unknown;
      repository?: { owner?: unknown; name?: unknown };
      verdict?: { reasons?: { detail?: string }[] };
      original?: unknown;
    } | null;
    if (result?.ok === false && result.verdict?.reasons?.some((reason) => reason.detail === 'github rate limited')) {
      throw new GitHubRateLimitError('GitHub is busy. Please try again later.');
    }
    if (game.importFrom && result?.error === 'import_stopped')
      throw new CopyStoppedError('the copy failed after the last request had gone');
    if (response.status >= 500 || (response.ok && result?.ok !== true && result?.ok !== false)) {
      throw new ProvisioningOutcomeUnknownError('commit service outcome is unknown');
    }
    if (game.importFrom && response.status === 409 && result?.error === 'create_in_progress')
      throw new CopyRunningError('another request is copying this game');
    if (!response.ok || result?.ok !== true)
      throw new ProvisioningRefusedError(
        response.status,
        typeof result?.error === 'string' ? result.error : undefined,
        game.importFrom ? result?.verdict?.reasons?.[0]?.detail : undefined,
        result?.original === true,
      );
    if (typeof result.sha !== 'string' || !/^[0-9a-f]{40}$/.test(result.sha)) {
      throw new ProvisioningOutcomeUnknownError('commit service returned an invalid create commit');
    }
    const { owner, name } = game.ownRepository ? (result.repository ?? {}) : this.#instanceRepo;
    if (typeof owner !== 'string' || typeof name !== 'string')
      throw new ProvisioningOutcomeUnknownError('commit service returned no game repository');
    return {
      owner,
      repo: name,
      url: `https://github.com/${owner}/${name}`,
      path: game.ownRepository ? ROOT_GAME_PATH : gameFolder(game.slug),
      sha: result.sha,
    };
  }
}
