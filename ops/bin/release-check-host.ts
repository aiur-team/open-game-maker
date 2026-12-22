import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { parseEnv } from 'node:util';

import { healthDeploymentCurrent, type HealthDeployment } from './game-health-state.ts';

export type ReleaseBuild = { gameId: string; slug: string | null; buildId: string; gitSha: string };
type CandidateBuild = ReleaseBuild & { designRev: number; playPassed?: boolean };
type ReviewBuild = ReleaseBuild & { reviewNeedsPlay?: boolean; reviewNeedsPost?: boolean };
type LiveBuild = ReviewBuild & { releaseId: string };
export type ReleaseInventory = {
  enabled: boolean;
  artifactReleaseGate: boolean;
  candidates: CandidateBuild[];
  live: LiveBuild[];
  rejected: ReleaseBuild[];
  skipped?: ReviewBuild[];
};
type Failure = Pick<ReleaseBuild, 'gameId' | 'slug' | 'buildId'> & {
  releaseId?: string;
  designRev?: number;
  healthDeployment?: HealthDeployment;
};
type QueuedVerdict = Failure & { verdict?: 'passed'; repairDelivered?: boolean };
type Result = {
  publishResult: 'published' | 'skipped' | 'failed' | 'pending';
  rolledBack?: boolean;
  skipReason?: 'private';
};
type Backfill = {
  ready: boolean;
  games: {
    gameId: string;
    slug: string | null;
    buildId: string | null;
    releaseId: string | null;
    releaseBuildId: string | null;
    designRev: number | null;
    status: string;
    error?: string;
  }[];
};

export function readApiEnv(): NodeJS.Dict<string> {
  const dir = process.env.OGM_ENV_DIR || join(homedir(), '.config', 'ogm', 'env');
  return parseEnv(readFileSync(join(dir, 'api.env'), 'utf8'));
}

export function releaseChecksEnabled(api: NodeJS.Dict<string>): boolean {
  return ['true', '1'].includes(process.env.OGM_GAME_RELEASE_CHECK ?? api.OGM_GAME_RELEASE_CHECK ?? '');
}

export const validId = (value: string) => /^[A-Za-z0-9_-]+$/u.test(value);

function liveVerdictName(releaseId: string, deployment?: HealthDeployment): string {
  if (deployment && !/^[0-9a-f-]{36}$/u.test(deployment.generation)) throw new Error('invalid health generation');
  return `live-${releaseId}${deployment ? `-health-${deployment.generation}` : ''}`;
}

export class ReleaseCheckHost {
  readonly state: string;
  private readonly repo: string;
  private readonly api: URL;
  private readonly token: string;

  constructor(repo: string, env: NodeJS.Dict<string>, api?: string) {
    this.repo = repo;
    this.state = join(process.env.OGM_QA_ROOT || join(homedir(), '.local/state/ogm/qa'), 'release-checks');
    const port = process.env.OGM_API_PORT || env.OGM_API_PORT;
    this.api = new URL(api || `http://127.0.0.1:${port}`);
    if (this.api.protocol !== 'http:' || this.api.hostname !== '127.0.0.1' || this.api.username || this.api.password)
      throw new Error('release checks require a loopback API URL');
    this.token = process.env.OGM_INTERNAL_TOKEN || env.OGM_INTERNAL_TOKEN || '';
    if (!this.token) throw new Error('release checks require the internal API token');
  }

  private async request<T>(endpoint: string, body?: object): Promise<T> {
    const response = await fetch(new URL(`/internal/operator/${endpoint}`, this.api), {
      method: body === undefined ? 'GET' : 'POST',
      headers: { 'x-ogm-internal': this.token, 'content-type': 'application/json' },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
      redirect: 'error',
      signal: AbortSignal.timeout(body === undefined ? 30_000 : 300_000),
    });
    if (!response.ok) throw new Error(`release check API returned HTTP ${response.status}`);
    return (await response.json()) as T;
  }

  inventory(rejectedBuildId?: string): Promise<ReleaseInventory> {
    const query = rejectedBuildId ? `?rejectedBuildId=${encodeURIComponent(rejectedBuildId)}` : '';
    return this.request(`release-checks${query}`);
  }

  backfill(apply: boolean): Promise<Backfill> {
    return this.request('release-checks/backfill', apply ? {} : undefined);
  }

  private submit(build: Failure, result: 'passed' | 'failed'): Promise<Result> {
    const { gameId, buildId, releaseId, designRev } = build;
    if (![gameId, buildId, ...(releaseId ? [releaseId] : [])].every(validId))
      throw new Error('invalid release check identifiers');
    return this.request(`games/${gameId}/builds/${buildId}/release-check`, {
      result,
      ...(releaseId ? { releaseId } : { designRev }),
    });
  }

  failure(build: Failure, repairDelivered = false): Promise<Result> {
    return this.queueVerdict(repairDelivered ? { ...build, repairDelivered } : build);
  }

  pendingLive(gameId: string, buildId: string, releaseId: string, deployment?: HealthDeployment): boolean {
    if (![gameId, buildId, releaseId].every(validId)) throw new Error('invalid release check identifiers');
    return existsSync(
      join(this.state, 'failures', `${gameId}.${buildId}.${liveVerdictName(releaseId, deployment)}.json`),
    );
  }

  /** Keep the exact verdict until the API and any resulting repair have both settled. */
  private async queueVerdict(build: QueuedVerdict): Promise<Result> {
    const { gameId, buildId, releaseId, designRev } = build;
    if (![gameId, buildId, ...(releaseId ? [releaseId] : [])].every(validId))
      throw new Error('invalid release check identifiers');
    if (!releaseId && (designRev === undefined || !Number.isSafeInteger(designRev) || designRev < 0))
      throw new Error('invalid candidate design revision');
    const dir = join(this.state, 'failures');
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    const checked = releaseId
      ? liveVerdictName(releaseId, build.healthDeployment)
      : `${build.verdict === 'passed' ? 'promotion' : 'candidate'}-${designRev}`;
    const file = join(dir, `${gameId}.${buildId}.${checked}.json`);
    const temporary = `${file}.${randomUUID()}.tmp`;
    writeFileSync(temporary, JSON.stringify(build), { mode: 0o600 });
    renameSync(temporary, file);
    const { outcome, delivered } = await this.deliverVerdict(build, file);
    if (!delivered) process.stderr.write(`Repair ticket delivery pending for ${gameId}\n`);
    return outcome;
  }

  private async deliverVerdict(build: QueuedVerdict, file: string): Promise<{ outcome: Result; delivered: boolean }> {
    if (build.healthDeployment && !(await healthDeploymentCurrent(build.healthDeployment))) {
      rmSync(file, { force: true });
      return { outcome: { publishResult: 'skipped' }, delivered: true };
    }
    const outcome = await this.submit(build, build.verdict ?? 'failed');
    if (outcome.publishResult === 'failed' && !build.repairDelivered) {
      const script = process.env.OGM_QA_GAME_REPAIR || join(this.repo, 'ops/bin/ogm-game-repair');
      const issued = spawnSync(
        script,
        [
          build.gameId,
          build.slug || build.gameId,
          build.buildId,
          build.releaseId ? 'live' : build.verdict === 'passed' ? 'promotion' : 'candidate',
        ],
        { timeout: 120_000, stdio: ['ignore', 2, 2] },
      );
      if (issued.error || issued.status !== 0) return { outcome, delivered: false };
    } else if (
      outcome.publishResult !== 'failed' &&
      outcome.publishResult !== 'skipped' &&
      !(outcome.publishResult === 'pending' && !build.releaseId) &&
      !(outcome.publishResult === 'published' && build.verdict === 'passed')
    ) {
      throw new Error('invalid release failure response');
    }
    // Pending candidates remain in the inventory for another check.
    rmSync(file, { force: true });
    return { outcome, delivered: true };
  }

  async retryFailures(): Promise<boolean> {
    const dir = join(this.state, 'failures');
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    let delivered = true;
    for (const entry of readdirSync(dir)) {
      if (!entry.endsWith('.json')) continue;
      const file = join(dir, entry);
      try {
        const verdict = JSON.parse(readFileSync(file, 'utf8')) as QueuedVerdict;
        if ((await this.deliverVerdict(verdict, file)).delivered) continue;
      } catch (error) {
        if ((error as NodeJS.ErrnoException)?.code === 'ENOENT') continue;
      }
      delivered = false;
      process.stderr.write(`Release repair pending for ${entry}\n`);
    }
    return delivered;
  }

  play(build: Pick<CandidateBuild, 'gameId' | 'slug' | 'buildId' | 'designRev'>): number {
    const ref = build.slug || build.gameId;
    if (![ref, build.buildId].every(validId) || !Number.isSafeInteger(build.designRev) || build.designRev < 0)
      throw new Error('invalid game, build or design revision');
    const script = process.env.OGM_QA_GAME_PLAY || join(this.repo, 'ops/bin/ogm-qa-game-play');
    const result = spawnSync(
      script,
      [
        '--release-check',
        '--game',
        ref,
        '--build',
        build.buildId,
        '--release-rev',
        String(build.designRev),
        '--repo',
        this.repo,
      ],
      { timeout: 3_600_000, stdio: ['ignore', 2, 2] },
    );
    return result.error || result.status === null ? 75 : result.status;
  }

  runReviewSweep(cli: string): number {
    mkdirSync(this.state, { recursive: true, mode: 0o700 });
    // Both the release sweep and the dedicated review timer share the same bounded worker pool.
    const run = spawnSync(
      'flock',
      [
        '-n',
        '-F',
        '-E',
        '76',
        join(this.state, 'review-sweep.lock'),
        process.execPath,
        cli,
        '--repo',
        this.repo,
        '--api',
        this.api.toString(),
        '--review-sweep',
        '--locked',
      ],
      { stdio: 'inherit', timeout: 3_900_000 },
    );
    if (run.status === 76) return 0;
    return run.error || run.status === null ? 75 : run.status;
  }

  async retryHeldReview(builds: ReviewBuild[]): Promise<void> {
    const dir = join(this.state, 'review-play');
    const started = Date.now();
    const due = builds
      .filter(
        (build) =>
          (build.reviewNeedsPlay || build.reviewNeedsPost) &&
          [build.gameId, build.slug || build.gameId, build.buildId].every(validId),
      )
      .map((build) => {
        const marker = join(dir, build.gameId);
        return { build, marker, lastAttempt: statSync(marker, { throwIfNoEntry: false })?.mtimeMs ?? 0 };
      })
      .filter(({ lastAttempt }) => started - lastAttempt >= 300_000)
      .sort((a, b) => a.lastAttempt - b.lastAttempt);
    if (!due.length) return;
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    const plays = due.filter(({ build }) => !build.reviewNeedsPost);
    const posts = due.filter(({ build }) => build.reviewNeedsPost);
    const failures: string[] = [];
    // Finish running checks, but stop admitting work after three minutes so the next tick can refresh inventory.
    // The longest check has a one-hour timeout, inside the service's 65-minute deadline.
    const deadline = started + 180_000;
    const drain = async (queue: typeof due) => {
      while (queue.length && Date.now() < deadline) {
        const next = queue.shift()!;
        try {
          await this.retryHeldRound(next.build, next.marker);
        } catch (error) {
          const { gameId, buildId } = next.build;
          failures.push(
            `${gameId} build ${buildId}: ${error instanceof Error ? error.message : 'held review retry did not finish'}`,
          );
        }
      }
    };
    // Independent lanes: stored phone proof can be posted while both bounded browser workers are busy.
    await Promise.all([drain(plays), drain(plays), drain(posts), drain(posts)]);
    if (failures.length) throw new Error(failures.join('\n'));
  }

  private async retryHeldRound(build: ReviewBuild, marker: string): Promise<void> {
    const { gameId, slug, buildId } = build;
    let attempted = true;
    try {
      if (build.reviewNeedsPost) {
        await this.request(`games/${gameId}/builds/${buildId}/prototype-review/retry`, {});
      } else {
        const script = process.env.OGM_QA_GAME_PLAY || join(this.repo, 'ops/bin/ogm-qa-game-play');
        const locks = join(dirname(this.state), 'review-play-locks');
        mkdirSync(locks, { recursive: true, mode: 0o700 });
        const status = await new Promise<number | null>((resolve) => {
          // Use a process-group timeout so the play's browser children cannot outlive the slot and build lock.
          const run = spawn(
            'timeout',
            [
              '--kill-after=30s',
              '3600s',
              'flock',
              '-n',
              '-E',
              '76',
              join(locks, `${slug || gameId}-${buildId}.lock`),
              script,
              '--game',
              slug || gameId,
              '--build',
              buildId,
              '--repo',
              this.repo,
              '--held-review',
            ],
            { stdio: ['ignore', 2, 2] },
          );
          run.once('error', () => resolve(null));
          run.once('close', resolve);
        });
        if (status === 76) {
          attempted = false;
          return;
        }
        if (status !== 0) throw new Error('held review play incomplete');
      }
    } finally {
      if (attempted) writeFileSync(marker, '', { mode: 0o600 });
    }
  }

  async check(build: CandidateBuild): Promise<Result> {
    const verdict = build.playPassed ? 0 : this.play(build);
    if (verdict === 0) return this.queueVerdict({ ...build, verdict: 'passed' });
    if (verdict === 1) return this.failure(build);
    return { publishResult: 'pending' };
  }
}
