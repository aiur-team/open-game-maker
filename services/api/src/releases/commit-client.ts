import { CommitResult, type CommitOp } from '@ogm/contracts';
import { Agent } from 'undici';

export interface CommitClient {
  execute(operation: CommitOp): Promise<CommitResult>;
}

export class CommitUnavailable extends Error {
  constructor(message = 'commit service unavailable') {
    super(message);
    this.name = 'CommitUnavailable';
  }
}

/*
 * The commit service answers 502 when a GitHub call inside an operation fails; GitHub's own 5xx are usually gone a few
 * seconds later (og#1641: a Blobs publish that passed every check failed on one `git/blobs` 500). Ask again on a 5xx
 * the service sent back, never on a lost response, and never for create_game, which may have taken effect.
 */
const RETRY_STATUSES = new Set([502, 503, 504]);
/*
 * A design fold rewrites the game's design files: for Blobs (3,100 files) it ran past 30 s and committed after the API
 * had given up (og#1641, 04:53Z). A release gate reads every file through GitHub and, for a game with no committed
 * inventory, checks its vendored bytes against the host asset library (#3407). The publish CLI waits 300 s for the
 * upload, then polls the job by request id for 20 min more. A restore passes the same gate as a release.
 */
const TIMEOUT_MS = 30_000;
const SLOW_TIMEOUTS_MS: Partial<Record<CommitOp['kind'], number>> = {
  fold_design: 240_000,
  save_editor_files: 240_000,
  save_version: 240_000,
  // A song from a new pack: reads every file of the game's packs to refresh its inventory (#4964). The editor waits
  // 120 s for its answer, and after a longer one the same save again finds the song locked.
  lock_slot_assets: 110_000,
  // Fetches both repositories.
  bring_offer: 5 * 60_000,
  read_offer: 5 * 60_000,
  take_over: 5 * 60_000,
  // Read both states of the game and check what they give together.
  compare_offer: 240_000,
  land_offer: 240_000,
  // A fork: brings the original's history into a new repository and checks every file there (#4714).
  create_game: 20 * 60_000,
  release: 20 * 60_000,
  restore_game: 20 * 60_000,
  // Stores and checks every file of the change; handing in the same change again finds what the first attempt made.
  submit_change: 240_000,
};
/*
 * fetch's default dispatcher drops a response whose headers or body take over 300 s (UND_ERR_HEADERS_TIMEOUT), which
 * failed every Blobs publish with `fetch failed` while the service went on to tag the release (#3492). Let the longest
 * budget through; each call's AbortSignal still sets its own limit.
 */
const LONGEST_TIMEOUT_MS = Math.max(TIMEOUT_MS, ...Object.values(SLOW_TIMEOUTS_MS));
const dispatcher = new Agent({ headersTimeout: LONGEST_TIMEOUT_MS, bodyTimeout: LONGEST_TIMEOUT_MS });

export class HttpCommitClient implements CommitClient {
  // Unset in the prod API role, which has no commit service: every operation is then unavailable.
  constructor(
    private readonly baseUrl: string | undefined,
    private readonly token: string | undefined,
    private readonly fetcher: typeof fetch = fetch,
    private readonly retryDelaysMs: readonly number[] = [2_000, 5_000],
  ) {}

  async execute(operation: CommitOp): Promise<CommitResult> {
    if (!this.baseUrl || !this.token) throw new CommitUnavailable('commit service is not configured');
    const delays = operation.kind === 'create_game' ? [] : this.retryDelaysMs;
    for (let attempt = 0; ; attempt++) {
      let response: Response;
      const init: RequestInit & { dispatcher: Agent } = {
        method: 'POST',
        headers: { authorization: `Bearer ${this.token}`, 'content-type': 'application/json' },
        body: JSON.stringify(operation),
        signal: AbortSignal.timeout(SLOW_TIMEOUTS_MS[operation.kind] ?? TIMEOUT_MS),
        dispatcher,
      };
      try {
        response = await this.fetcher(new URL('/internal/commit', this.baseUrl), init);
      } catch (error) {
        throw new CommitUnavailable((error as Error).message);
      }
      if (RETRY_STATUSES.has(response.status) && attempt < delays.length) {
        await new Promise((resolve) => setTimeout(resolve, delays[attempt]));
        continue;
      }
      if (!response.ok) throw new CommitUnavailable(`commit service returned ${response.status}`);
      try {
        return CommitResult.parse(await response.json());
      } catch (error) {
        throw new CommitUnavailable((error as Error).message);
      }
    }
  }
}
