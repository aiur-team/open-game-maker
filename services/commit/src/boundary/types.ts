import type { AssetsLock, BoundaryVerdict } from '@ogm/contracts';
import type { DerivativeSource } from '@ogm/game-repo-template';
import type { LibraryVerification, PinnedSource, ProvenanceGrant } from '@ogm/asset-cards';
import type { HostFileGrant } from '@ogm/asset-cards/host-grants';

export type BoundaryReason = BoundaryVerdict['reasons'][number];
export type BoundaryMode = 'diff' | 'tree';
export type BoundaryActor = 'agent' | 'platform';
export type BoundaryFileStatus = 'added' | 'modified' | 'removed' | 'renamed';

export type BoundaryFile = {
  path: string;
  status: BoundaryFileStatus;
  bytes: number;
  sha256: string;
  binary: boolean;
  privateCatalogueTile?: boolean;
  content?: string;
  mode?: string;
};

export type UnrecordedPin = { name: 'core' | 'instance'; sha256: string };

export type BoundaryInput = {
  mode: BoundaryMode;
  actor: BoundaryActor;
  visibility: 'private' | 'public';
  // A release for a private instance may reference restricted assets stored outside the repository.
  privateInstance?: true;
  draft: boolean;
  files: BoundaryFile[];
  /** Set when the commit service itself writes `files` and nothing else. A pull request's list can be incomplete. */
  exactFiles?: true;
  lockfile: AssetsLock | null;
  blocklist: ReadonlySet<string> | null;
  profileNames: string[];
  // Set for a change inside the instance monorepo: every touched path must sit in this game's folder.
  gamePath?: string;
  /** A root game may store its tool metadata in ogm/ while retaining repository-relative asset paths. */
  ogmDir?: 'ogm' | undefined;
  // Only a change the executor approved as a promotion may also touch `packages/`.
  promotion?: boolean;
  /** The checker verified this PR's root lockfile against its base and selected game. */
  scopedRootLockfile?: boolean;
  /** Registry-verified integrity values and public contact lines for this scoped lockfile. */
  verifiedLockfileIntegrities?: ReadonlySet<string>;
  publicLockfileEmailMatches?: ReadonlySet<string>;
  /** The lockfile's package count, when it is more than the check looks up. */
  lockfilePackagesOverLimit?: number | undefined;
  /** All vendored core and instance packages at the head of a diff that touches one. A tree lists them in `files`. */
  pinFiles?: BoundaryFile[];
  /** SHA-256 by path of the vendored files that equal this host's own build of a main commit. */
  verifiedPinFiles?: ReadonlyMap<string, string>;
  /** The verified archives by the path a lockfile entry names them with, and the package the pin file says each one is. */
  pinnedArchives?: ReadonlyMap<string, { integrity: string; name: string | undefined }>;
  pinProblems?: BoundaryReason[];
  /** Pins this host has no record of yet: `gm games core-pin` can still prove them for the same head. */
  unrecordedPins?: UnrecordedPin[];
  /** Source rights independently resolved from the host library catalogue. */
  verifiedSources?: ReadonlyMap<string, DerivativeSource>;
  libraryVerification?: LibraryVerification;
  /** Inventory read from the selected commit, never from a caller's working tree. */
  inventoryText?: string | null;
  inventoryFailure?: string;
  /** The host could not complete verification; callers should retry instead of reworking the game. */
  inventoryUnavailable?: boolean;
  /** The packed hashes from a parsed inventory; scanners still inspect all other raw text. */
  inventoryHashPayload?: string;
  /** Host entry points require catalogue evidence; isolated rule tests can evaluate individual rules without it. */
  requireLibraryVerification?: true;
  /** Host evidence for agent-made asset records: verified card sources and this game's grants (#3215). */
  provenance?: {
    game: string | undefined;
    sources: ReadonlyMap<string, PinnedSource>;
    grants: readonly ProvenanceGrant[] | undefined;
  };
  /** Exact files the host lets this private game ship; undefined when the game cannot have grants (#3660). */
  fileGrants?: HostFileGrant[] | undefined;
  /** The granted library copies that the host library's own cards offer for free redistribution. */
  freeLibraryCopies?: ReadonlySet<string>;
  /** Publish checks return every finding so one run can diagnose the whole game. */
  reportAllFindings?: boolean;
};

export type BoundaryRule = (input: BoundaryInput) => BoundaryReason[];
