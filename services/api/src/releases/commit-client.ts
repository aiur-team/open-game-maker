import { CommitResult, type CommitOp } from '@ogm/contracts';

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
 * A release gate reads every file of the game through GitHub, and a design fold rewrites its design files: for Blobs
 * (3,100 files) both run past 30 s, and the fold committed after the API had given up (og#1641, 04:53Z). The upload
 * that waits on them allows 300 s.
 */
const SLOW_OPERATIONS = new Set<CommitOp['kind']>(['release', 'fold_design']);
const TIMEOUT_MS = 30_000;
const SLOW_TIMEOUT_MS = 240_000;

export class HttpCommitClient implements CommitClient {
  constructor(
    private readonly baseUrl: string,
    private readonly token: string,
    private readonly fetcher: typeof fetch = fetch,
    private readonly retryDelaysMs: readonly number[] = [2_000, 5_000],
  ) {}

  async execute(operation: CommitOp): Promise<CommitResult> {
    const delays = operation.kind === 'create_game' ? [] : this.retryDelaysMs;
    for (let attempt = 0; ; attempt++) {
      let response: Response;
      try {
        response = await this.fetcher(new URL('/internal/commit', this.baseUrl), {
          method: 'POST',
          headers: { authorization: `Bearer ${this.token}`, 'content-type': 'application/json' },
          body: JSON.stringify(operation),
          signal: AbortSignal.timeout(SLOW_OPERATIONS.has(operation.kind) ? SLOW_TIMEOUT_MS : TIMEOUT_MS),
        });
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
