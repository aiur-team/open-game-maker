import { ROOT_GAME_PATH } from '@ogm/contracts';

import type { GitHubApp } from '../types.js';
import type { BoundaryApi } from './api-client.js';
import type { BlocklistLoader } from './blocklist.js';
import { BoundaryCheckPoster } from './check-run.js';
import { pinsUnrecorded, withVerifiedPins, type CoreEvidence } from './vendored-pins.js';
import { evaluateDiff } from './evaluate.js';
import { readFileGrants } from './file-grants.js';
import { isGameAllowlistPath } from './allowlist-path.js';
import { BoundaryInputError, buildDiffInput, pullChangedFiles } from './inputs.js';
import { withChangedLockfile } from './changed-lockfile.js';
import { withVerifiedSources } from './verified-sources.js';
import type { UnrecordedPin } from './types.js';
import type { BoundaryCheckRequest, BoundaryGame } from './poller.js';

export type PullFile = { filename: string; status: string; sha: string };

// The one game whose folder every changed file sits in. A pull request that spans folders belongs to no game.
export function gameForChangedFiles(changed: { filename: string }[], games: BoundaryGame[]): BoundaryGame | null {
  // A standalone game owns its whole repository, its root lockfile included; registration keeps it alone there.
  if (games.length === 1 && games[0]!.path === ROOT_GAME_PATH) return changed.length > 0 ? games[0]! : null;
  const gameFiles = changed.filter((file) => file.filename !== 'pnpm-lock.yaml');
  if (gameFiles.length === 0) return null;
  const owners = games.filter((game) =>
    gameFiles.every(
      (file) =>
        game.path === ROOT_GAME_PATH ||
        file.filename === game.path ||
        file.filename.startsWith(`${game.path}/`) ||
        isGameAllowlistPath(file.filename, game.path),
    ),
  );
  return owners.length === 1 ? (owners[0] ?? null) : null;
}

export class BoundaryChecker {
  readonly #app: GitHubApp;
  readonly #api: BoundaryApi;
  readonly #blocklist: BlocklistLoader;
  readonly #poster: BoundaryCheckPoster;
  readonly #core: CoreEvidence;
  readonly #assetsRoot: string | undefined;
  readonly #grantsHome: string | undefined;
  readonly #unrecorded = new Map<string, UnrecordedPin[]>();

  constructor(
    options: {
      app: GitHubApp;
      api: BoundaryApi;
      blocklist: BlocklistLoader;
      poster?: BoundaryCheckPoster;
      assetsRoot?: string;
      grantsHome?: string;
    } & CoreEvidence,
  ) {
    this.#app = options.app;
    this.#api = options.api;
    this.#blocklist = options.blocklist;
    this.#poster = options.poster ?? new BoundaryCheckPoster();
    this.#core = options;
    this.#assetsRoot = options.assetsRoot;
    this.#grantsHome = options.grantsHome;
  }

  async check(request: BoundaryCheckRequest): Promise<'waiting' | undefined> {
    const head = `${request.repository.owner}/${request.repository.name}@${request.pull.headSha}`;
    const waiting = this.#unrecorded.get(head);
    if (waiting && pinsUnrecorded(waiting, this.#core)) return 'waiting';
    const github = await this.#app.forOwner(request.repository.owner);
    if (await this.#poster.exists(github.request, request.repository, request.pull.headSha)) return undefined;
    const changed = await pullChangedFiles(github.request, request.repository, request.pull.number);
    const game = gameForChangedFiles(changed, request.games);
    if (game === null) {
      // Every game lives in its own folder of the instance repository; a change spanning folders is refused here.
      await this.#poster.post(github.request, request.repository, request.pull.headSha, {
        allowed: false,
        reasons: [
          {
            code: 'path',
            detail: 'a pull request may only change one game folder',
          },
        ],
      });
      return undefined;
    }
    const [blocklist, profileNames] = await Promise.all([this.#blocklist.load(), this.#api.piiTerms(game.gameId)]);
    const built = await buildDiffInput({
      request: github.request,
      repository: request.repository,
      prNumber: request.pull.number,
      pull: request.pull,
      changed,
      blocklist,
      profileNames,
      gamePath: game.path,
      fileGrants: readFileGrants(this.#grantsHome, request.repository, game),
    }).catch(async (error: unknown) => {
      if (!(error instanceof BoundaryInputError)) throw error;
      await this.#poster.post(github.request, request.repository, request.pull.headSha, {
        allowed: false,
        reasons: [{ code: 'path', detail: error.message }],
      });
      return null;
    });
    if (!built) return undefined;
    built.input = withVerifiedPins(built.input, this.#core);
    built.input = await withChangedLockfile(built.input, {
      request: github.request,
      repository: request.repository,
      gamePath: game.path,
      changed,
      baseSha: async () => {
        const pull = await github.request<{ base: { sha: string }; head: { sha: string } }>(
          'GET /repos/{owner}/{repo}/pulls/{pull_number}',
          { ...request.repository, repo: request.repository.name, pull_number: request.pull.number },
        );
        return pull.data.head.sha === request.pull.headSha ? pull.data.base.sha : undefined;
      },
      registryFetch: this.#core.registryFetch,
    });
    const verdict = evaluateDiff(await withVerifiedSources(built.input, this.#assetsRoot));
    return this.#post(github.request, request.repository, head, built, verdict);
  }

  async #post(
    request: Parameters<BoundaryCheckPoster['post']>[0],
    repository: BoundaryCheckRequest['repository'],
    head: string,
    built: Awaited<ReturnType<typeof buildDiffInput>>,
    verdict: ReturnType<typeof evaluateDiff>,
  ): Promise<'waiting' | undefined> {
    const unrecorded = built.input.unrecordedPins;
    if (!unrecorded) {
      this.#unrecorded.delete(head);
      await this.#poster.post(request, repository, built.headSha, verdict);
      return undefined;
    }
    // Without the record the vendored files and their lock entries look foreign too, so the missing record comes first.
    const missing = built.input.pinProblems ?? [];
    const reasons = [...missing, ...verdict.reasons.filter((reason) => !missing.includes(reason))];
    await this.#poster.post(request, repository, built.headSha, { ...verdict, reasons }, true);
    this.#unrecorded.set(head, unrecorded);
    return 'waiting';
  }
}
