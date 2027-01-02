import type { RepoMove } from '@ogm/game-repo-template/release-commit-map';

import type { CopyHistory, CopyUpstream } from '../copy-history.js';
import type { OfferCarrier } from '../offer-carrier.js';
import type { GameRepositoryRecords } from '../game-repository-record.js';
import type { BoundaryGate } from '../gate.js';
import type { PublicRepositories } from '../public-repositories.js';
import type { StudioCheckouts } from '../studio-checkout.js';
import type { TemplateLabel, TemplateSource } from '../template-source.js';
import type { GameRepository, GitHubApp, GitHubRequest } from '../types.js';

export type RepositoryResolver = {
  // A game resolves to the instance repository plus the game's folder and current slug.
  resolve(gameId: string): Promise<GameRepository>;
};

/** What making a repository for one new game or fork needs beside the App (#4708, #4714). */
export type OwnRepositories = {
  records: GameRepositoryRecords;
  render(
    templateRef: string,
    game: { slug: string; repo: string },
  ): Promise<{ files: RepositoryFile[]; labels: TemplateLabel[] }>;
  /** Brings the original's release into the repository of a fork, with its history where the fork may have that. */
  copyHistory: CopyHistory;
  /** Brings a public repository of someone else into the repository of an import. */
  copyUpstream: CopyUpstream;
  /** A personal account's own credential. GitHub lets no App installation create a repository there. */
  asUser?: GitHubRequest | undefined;
  wait(milliseconds: number): Promise<void>;
};
export type RepositoryFile = {
  path: string;
  content: string | Uint8Array;
  mode?: '100644' | '100755' | '120000';
};

export type OperationContext = {
  app: GitHubApp;
  gate: BoundaryGate;
  repos: RepositoryResolver;
  /** The host's release commit map of a game that moved to its own repository. */
  repoMove?: (gameId: string, repository: GameRepository) => RepoMove | null;
  templates: TemplateSource;
  ownRepositories?: OwnRepositories;
  checkouts?: StudioCheckouts;
  /** What people find when they look for a game to import (#4030). */
  publicRepositories?: PublicRepositories;
  /** Moves an offer between the repositories of a copy and its original (#4912). */
  offers?: OfferCarrier;
  builderBotLogin: string;
  /** The host asset library, to refresh a game's inventory when a picked asset comes from a new pack (#4964). */
  assetsRoot?: string | undefined;
  platformIssueRepo: { owner: string; name: string };
};
