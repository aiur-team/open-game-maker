import type { BoundaryVerdict, CommitOp, CommitResult } from '@ogm/contracts';

export type { BoundaryVerdict, CommitOp, CommitResult };

export type Visibility = 'private' | 'public';

export type Repository = {
  owner: string;
  name: string;
  visibility: Visibility;
};

/*
 * One game's home inside the instance repository. `path` is the game's folder (`games/<slug>/`) and stays fixed for the
 * life of the game, so renaming a game never moves its history; `slug` is the current URL slug used in release tags.
 * `hadFileGrants` says the host once let files into this private repository that must not become public (#3660).
 */
export type GameRepository = Repository & { path: string; slug: string; hadFileGrants?: true };

export type GitHubResponse<T = unknown> = {
  data: T;
  headers?: Record<string, string | undefined>;
  status?: number;
};

export type GitHubRequest = <T = unknown>(
  route: string,
  parameters?: Record<string, unknown>,
) => Promise<GitHubResponse<T>>;

export type GitHubIdentity = {
  name: string;
  email: string;
};

export type AuthenticatedGitHub = {
  accountType: 'Organization' | 'User';
  request: GitHubRequest;
};

export type GitHubApp = {
  forOwner(owner: string, signal?: AbortSignal): Promise<AuthenticatedGitHub>;
  identity(): Promise<GitHubIdentity>;
  /** Whether the App may administer repositories of this account, as GitHub has it now: an organization lets it create them. */
  administers?(owner: string, signal?: AbortSignal): Promise<boolean>;
};

export type GitHubInstallations = {
  // The account login an installation of the App belongs to, or null when GitHub has no such installation.
  installationLogin(installationId: number): Promise<string | null>;
  /** Whether the App is installed on this very repository, not only on its owner's account (#4569). */
  installedOn?(owner: string, name: string, signal?: AbortSignal): Promise<boolean>;
  /*
   * The account login of the installation the user who authorized `code` controls, or null when GitHub reports no
   * such installation for that user. Throws when the App's OAuth client id and secret are not configured, so a
   * caller never mistakes "cannot prove" for "not installed".
   */
  installationLoginForUser(installationId: number, code: string): Promise<string | null>;
  /** False when the App's OAuth client is not configured, so no account can be connected (#3876). */
  canProveOwnership?: boolean;
};

export type OperationName = CommitOp['kind'];
