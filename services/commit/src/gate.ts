import type { BoundaryVerdict, OperationName, Repository, Visibility } from './types.js';

export type GateInput = {
  kind: OperationName;
  gameId: string;
  repository: Repository & { slug?: string };
  targetVisibility?: Visibility;
  files?: { path: string; content: string; mode?: string }[];
  prNumber?: number;
  sha?: string;
  // A `submit_change` has no pull request yet: the parent of the commit `sha`, and the files that differ, as GitHub
  // lists them for a pull request.
  parentSha?: string;
  changed?: { filename: string; status: 'added' | 'modified' | 'removed'; sha: string }[];
  privateInstance?: true;
  // The API says this build was published with the host's file grants and its game is still private.
  hostFileGrants?: true | undefined;
  // The game's folder in the instance repository; set for every change inside it.
  gamePath?: string;
  // Set only for a change the executor approved as a promotion into `packages/`.
  promotion?: boolean;
};

export interface BoundaryGate {
  evaluate(input: GateInput): Promise<BoundaryVerdict>;
}
