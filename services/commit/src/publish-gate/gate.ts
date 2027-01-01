import { createHash } from 'node:crypto';

import { GitHubRateLimitError } from '../github-request.js';
import type { BoundaryVerdict } from '@ogm/contracts';

import type { BoundaryApi } from '../boundary/api-client.js';
import { withChangedLockfile } from '../boundary/changed-lockfile.js';
import { readFileGrants } from '../boundary/file-grants.js';
import { withVerifiedSources } from '../boundary/verified-sources.js';
import {
  RegistryUnavailableError,
  withCoreEvidence,
  withVerifiedPins,
  type CoreEvidence,
} from '../boundary/vendored-pins.js';
import type { BlocklistLoader } from '../boundary/blocklist.js';
import { evaluateBoundary, evaluateDiff } from '../boundary/evaluate.js';
import {
  BoundaryInputError,
  buildDiffInput,
  buildInlineDiffInput,
  buildInlineTreeInput,
  buildTreeInput,
  mainHead,
} from '../boundary/inputs.js';
import type { BoundaryGate, GateInput } from '../gate.js';
import { allowed } from '../result.js';
import type { GitHubApp, GitHubRequest } from '../types.js';
import type { BoundaryInput } from '../boundary/types.js';

class BoundaryGateInputError extends Error {
  constructor(field: string) {
    super(`boundary gate requires ${field}`);
    this.name = 'BoundaryGateInputError';
  }
}

function required<T>(value: T | undefined, field: string): T {
  if (value === undefined) throw new BoundaryGateInputError(field);
  return value;
}

function gateError(error: unknown): BoundaryVerdict {
  return {
    allowed: false,
    reasons: [{ code: 'denylist', detail: `gate error: ${error instanceof Error ? error.name : 'UnknownError'}` }],
  };
}

/** Everything the caller and the repository bring into a check. Facts of this host, such as asset cards, are not in it. */
function publishKey({
  files,
  visibility,
  privateInstance,
  fileGrants,
  blocklist,
  profileNames,
}: BoundaryInput): string {
  const contents = files.map(({ path, mode, sha256 }) => [path, mode, sha256]);
  const facts = [contents, visibility, privateInstance, fileGrants, blocklist && [...blocklist], profileNames];
  return createHash('sha256').update(JSON.stringify(facts)).digest('hex');
}

const gatedKinds = [
  'create_game',
  'fold_design',
  'update_asset_allowlist',
  'lock_slot_assets',
  'save_editor_files',
  'save_version',
  'bring_offer',
  'compare_offer',
  'merge',
  'release',
  'restore_game',
  'set_visibility',
  'submit_change',
];

/** How long the release that follows a restore may take its verdict. */
const RESTORED_MS = 10 * 60_000;

export class RealBoundaryGate implements BoundaryGate {
  readonly #app: GitHubApp;
  readonly #api: BoundaryApi;
  readonly #blocklist: BlocklistLoader;
  readonly #assetsRoot: string | undefined;
  readonly #core: CoreEvidence;
  readonly #grantsHome: string | undefined;
  /** What the last restore passed with, by game. */
  readonly #restored = new Map<string, { key: string; until: number }>();

  constructor(
    options: {
      app: GitHubApp;
      api: BoundaryApi;
      blocklist: BlocklistLoader;
      assetsRoot?: string;
      grantsHome?: string;
    } & CoreEvidence,
  ) {
    this.#app = options.app;
    this.#api = options.api;
    this.#blocklist = options.blocklist;
    this.#assetsRoot = options.assetsRoot;
    this.#core = options;
    this.#grantsHome = options.grantsHome;
  }

  async #evaluate(input: BoundaryInput, requireHost = false): Promise<BoundaryVerdict> {
    const evidence = await withCoreEvidence(input, this.#core);
    return evaluateBoundary(await withVerifiedSources(evidence, this.#assetsRoot, { requireHost }));
  }

  /**
   * A rollback restores a version and then releases it. The host check of the same files takes minutes for a large game,
   * and twice that is longer than a browser waits, so the release takes the verdict of its restore, once.
   */
  async #evaluatePublish({ kind, gameId }: GateInput, checked: BoundaryInput): Promise<BoundaryVerdict> {
    const key = publishKey(checked);
    const restored = this.#restored.get(gameId);
    this.#restored.delete(gameId);
    if (kind === 'release' && restored?.key === key && restored.until > Date.now()) return allowed();
    const verdict = await this.#evaluate(checked, true);
    if (kind === 'restore_game' && verdict.allowed)
      this.#restored.set(gameId, { key, until: Date.now() + RESTORED_MS });
    return verdict;
  }

  /** A change from outside passes the check of a pull request (`BoundaryChecker`) before it becomes one. */
  async #evaluateChange(
    input: GateInput,
    request: GitHubRequest,
    lists: Pick<BoundaryInput, 'blocklist' | 'profileNames'>,
  ): Promise<BoundaryVerdict> {
    const { repository } = input;
    const gamePath = required(input.gamePath, 'gamePath');
    const changed = required(input.changed, 'changed');
    const parentSha = required(input.parentSha, 'parentSha');
    const refuse = (detail: string): BoundaryVerdict => ({ allowed: false, reasons: [{ code: 'path', detail }] });
    try {
      const built = await buildDiffInput({
        ...{ request, repository, gamePath, changed, parentSha, ...lists },
        prNumber: 0,
        pull: { number: 0, headSha: required(input.sha, 'sha'), draft: false },
        fileGrants: readFileGrants(this.#grantsHome, repository, { ...input, slug: repository.slug }),
      });
      const checked = await withChangedLockfile(withVerifiedPins(built.input, this.#core), {
        ...{ request, repository, gamePath, changed },
        baseSha: async () => parentSha,
        registryFetch: this.#core.registryFetch,
      });
      return evaluateDiff(await withVerifiedSources(checked, this.#assetsRoot));
    } catch (error) {
      if (error instanceof BoundaryInputError) return refuse(error.message);
      if (error instanceof RegistryUnavailableError) return refuse(`${error.message}; try again later`);
      throw error;
    }
  }

  async evaluate(input: GateInput): Promise<BoundaryVerdict> {
    if (input.kind === 'set_visibility' && input.targetVisibility === 'private') return allowed();
    if (!gatedKinds.includes(input.kind)) return allowed();

    try {
      const [blocklist, profileNames] = await Promise.all([this.#blocklist.load(), this.#api.piiTerms(input.gameId)]);
      if (input.kind === 'set_visibility' && input.files !== undefined) {
        return await this.#evaluate(
          buildInlineTreeInput({
            files: input.files,
            visibility: 'public',
            actor: 'platform',
            blocklist,
            profileNames,
          }),
        );
      }

      const github = await this.#app.forOwner(input.repository.owner);

      if (input.kind === 'submit_change' || input.kind === 'compare_offer')
        return await this.#evaluateChange(input, github.request, { blocklist, profileNames });

      if (
        input.kind === 'fold_design' ||
        input.kind === 'update_asset_allowlist' ||
        input.kind === 'lock_slot_assets' ||
        input.kind === 'save_editor_files' ||
        input.kind === 'save_version' ||
        input.kind === 'bring_offer'
      ) {
        return await this.#evaluate(
          await buildInlineDiffInput({
            request: github.request,
            repository: input.repository,
            baseSha: required(input.sha, 'sha'),
            files: required(input.files, 'files'),
            blocklist,
            profileNames,
            ...(input.gamePath === undefined ? {} : { gamePath: input.gamePath }),
            ...(input.promotion === true ? { promotion: true } : {}),
          }),
        );
      }

      if (input.kind === 'merge') {
        const expectedHead = required(input.sha, 'sha');
        const built = await buildDiffInput({
          request: github.request,
          repository: input.repository,
          prNumber: required(input.prNumber, 'prNumber'),
          blocklist,
          profileNames,
          ...(input.gamePath === undefined ? {} : { gamePath: input.gamePath }),
          ...(input.promotion === true ? { promotion: true } : {}),
        });
        if (built.headSha !== expectedHead) {
          return {
            allowed: false,
            reasons: [{ code: 'denylist', detail: 'pull request head changed during boundary check' }],
          };
        }
        return await this.#evaluate(built.input);
      }

      // Going back publishes a version like a release does, so it is checked the same way (#4519).
      const publishes = input.kind === 'release' || input.kind === 'restore_game';
      const sha = publishes
        ? required(input.sha, 'sha')
        : (input.sha ?? (await mainHead(github.request, input.repository)));
      const tree = await buildTreeInput({
        request: github.request,
        repository: input.repository,
        sha,
        visibility: input.kind === 'set_visibility' ? 'public' : input.repository.visibility,
        blocklist,
        profileNames,
        ...(input.gamePath === undefined ? {} : { gamePath: input.gamePath }),
      });
      const checked: BoundaryInput = {
        ...tree,
        ...(publishes
          ? {
              fileGrants: readFileGrants(this.#grantsHome, input.repository, {
                ...input,
                slug: input.repository.slug,
              }),
            }
          : {}),
        ...(publishes && input.privateInstance === true ? { privateInstance: true } : {}),
        ...(publishes ? { reportAllFindings: true } : {}),
      };
      // A copy brings its original's files along; like a release, they are compared with the host library (#5163).
      if (!publishes) return await this.#evaluate(checked, input.kind === 'create_game');
      return await this.#evaluatePublish(input, checked);
    } catch (error) {
      if (error instanceof GitHubRateLimitError) throw error;
      return gateError(error);
    }
  }
}
