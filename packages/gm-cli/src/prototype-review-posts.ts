import { createHmac, randomBytes, randomUUID } from 'node:crypto';
import { linkSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { ReviewSubmission } from '@ogm/contracts';
import { z } from 'zod';

const pendingPost = z.object({
  api: z.string(),
  slug: z.string().min(1),
  submission: ReviewSubmission,
  tokenSignature: z.string().regex(/^[a-f0-9]{64}$/u),
  signature: z.string().regex(/^[a-f0-9]{64}$/u),
  attempts: z.number().int().positive(),
  nextAt: z.number().int().nonnegative(),
});
type PendingPost = z.infer<typeof pendingPost>;
type Request = (url: string, init: RequestInit) => Promise<{ status: number; body: string }>;
type PostResult =
  | { state: 'posted' | 'existing'; roundId: string }
  | { state: 'waiting'; reason?: string }
  | { state: 'failed'; status: number; reason: string };
type Destination = { api: string; token: string; request: Request };

function queueDir(home: string): string {
  return join(home, '.local', 'state', 'ogm', 'prototype-review-posts');
}

function validApi(api: string): boolean {
  try {
    const url = new URL(api);
    return (
      (url.protocol === 'https:' ||
        (url.protocol === 'http:' && ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname))) &&
      !url.username &&
      !url.password &&
      !url.search &&
      !url.hash
    );
  } catch {
    return false;
  }
}

function signingKey(home: string): string {
  const dir = join(home, '.config', 'ogm', 'env');
  const path = join(dir, 'review-outbox.env');
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  try {
    readFileSync(path);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    const temporary = `${path}.${randomUUID()}.tmp`;
    try {
      writeFileSync(temporary, `OGM_REVIEW_OUTBOX_KEY=${randomBytes(32).toString('hex')}\n`, {
        mode: 0o600,
        flag: 'wx',
      });
      try {
        linkSync(temporary, path);
      } catch (linkError) {
        if ((linkError as NodeJS.ErrnoException).code !== 'EEXIST') throw linkError;
      }
    } finally {
      rmSync(temporary, { force: true });
    }
  }
  const key = /^OGM_REVIEW_OUTBOX_KEY=([a-f0-9]{64})\n?$/u.exec(readFileSync(path, 'utf8'))?.[1];
  if (!key) throw new Error('invalid review outbox key');
  return key;
}

function tokenSignature(token: string, key: string): string {
  return createHmac('sha256', key).update(token).digest('hex');
}

function signPost(post: Pick<PendingPost, 'api' | 'slug' | 'submission' | 'tokenSignature'>, key: string): string {
  return createHmac('sha256', key)
    .update(JSON.stringify([post.api, post.slug, post.submission, post.tokenSignature]))
    .digest('hex');
}

/** Retire only a build the host explicitly lists as rejected; ambiguous 404s stay queued. */
async function rejected(post: PendingPost, dest: Destination): Promise<boolean> {
  const build = post.submission.media.find((item) => item.kind === 'build')?.ref;
  if (!build) return false;
  const response = await dest
    .request(`${dest.api}/internal/operator/release-checks?rejectedBuildId=${encodeURIComponent(build)}`, {
      headers: { 'x-ogm-internal': dest.token, accept: 'application/json' },
      redirect: 'error',
      signal: AbortSignal.timeout(30_000),
    })
    .catch(() => null);
  if (response?.status !== 200) return false;
  try {
    const result = JSON.parse(response.body) as { rejected?: { slug?: string; buildId?: string; gitSha?: string }[] };
    return (
      result.rejected?.some(
        (entry) => entry.slug === post.slug && entry.buildId === build && entry.gitSha === post.submission.sha,
      ) === true
    );
  } catch {
    return false;
  }
}

function saveAttempt(file: string, post: Omit<PendingPost, 'nextAt'>): void {
  const attempts = post.attempts + 1;
  const backoff = Math.min(300_000, 60_000 * 2 ** (attempts - 1));
  const payload = { ...post, attempts, nextAt: Date.now() + backoff };
  const temporary = `${file}.${randomUUID()}.tmp`;
  try {
    writeFileSync(temporary, JSON.stringify(payload), { mode: 0o600, flag: 'wx' });
    renameSync(temporary, file);
  } finally {
    rmSync(temporary, { force: true });
  }
}

async function deliver(post: Pick<PendingPost, 'slug' | 'submission'>, dest: Destination): Promise<PostResult> {
  const { status, body } = await dest
    .request(`${dest.api}/internal/operator/games/${encodeURIComponent(post.slug)}/prototype-reviews`, {
      method: 'POST',
      headers: { 'x-ogm-internal': dest.token, 'content-type': 'application/json' },
      body: JSON.stringify(post.submission),
      redirect: 'error',
      signal: AbortSignal.timeout(30_000),
    })
    .catch((error: unknown) => ({ status: 0, body: error instanceof Error ? error.message : String(error) }));
  if (status < 200 || status >= 300)
    return { state: 'failed', status, reason: `posting failed (HTTP ${status}): ${body}` };
  try {
    const result = JSON.parse(body) as { id?: unknown; state?: unknown; reason?: unknown };
    // A waiting response is durable but is not a visible review round yet.
    if (status === 202 && result.state === 'waiting')
      return { state: 'waiting', ...(typeof result.reason === 'string' ? { reason: result.reason } : {}) };
    if (typeof result.id === 'string' && result.id.trim())
      return { state: result.state === 'existing' ? 'existing' : 'posted', roundId: result.id };
  } catch {
    // A successful HTTP response without a receipt does not confirm delivery.
  }
  return { state: 'failed', status, reason: 'posting failed: response contained no round id.' };
}

/** Persist the submission before the first request so an API restart cannot lose it. */
export async function postPrototypeReview(home: string, slug: string, submission: ReviewSubmission, dest: Destination) {
  const dir = queueDir(home);
  const file = join(dir, `${submission.id}.json`);
  try {
    if (!validApi(dest.api)) throw new Error('invalid API');
    const key = signingKey(home);
    const post = {
      api: dest.api,
      slug,
      submission: ReviewSubmission.parse(submission),
      tokenSignature: tokenSignature(dest.token, key),
    };
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    saveAttempt(file, { ...post, signature: signPost(post, key), attempts: 0 });
  } catch {
    return {
      result: { state: 'failed', status: 0, reason: 'prototype review retry file could not be written' } as const,
      queued: false,
    };
  }
  const result = await deliver({ slug, submission }, dest);
  if (result.state === 'posted' || result.state === 'existing') {
    try {
      rmSync(file, { force: true });
      return { result, queued: false };
    } catch {
      return { result, queued: true, queueError: 'the accepted prototype review retry file could not be removed' };
    }
  }
  return { result, queued: true };
}

/** Retry the original id and payload; never store or redirect the internal token. */
export async function retryPrototypeReviews(home: string, dest: Destination, warn: (message: string) => void) {
  const dir = queueDir(home);
  let entries;
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return { accepted: 0, pending: 0 };
    throw error;
  }
  let accepted = 0;
  let pending = 0;
  let key: string;
  try {
    key = signingKey(home);
  } catch {
    warn('could not read the prototype review outbox key');
    return {
      accepted: 0,
      pending: entries.filter((entry) => entry.isFile() && /^[\da-f-]{36}\.json$/u.test(entry.name)).length,
    };
  }
  const due: { file: string; post: PendingPost }[] = [];
  for (const entry of entries) {
    if (!entry.isFile() || !/^[\da-f-]{36}\.json$/u.test(entry.name)) continue;
    const file = join(dir, entry.name);
    try {
      const post = pendingPost.parse(JSON.parse(readFileSync(file, 'utf8')));
      if (`${post.submission.id}.json` !== entry.name) throw new Error('submission id does not match file name');
      if (!validApi(post.api) || post.signature !== signPost(post, key)) throw new Error('invalid destination');
      if (post.api !== dest.api && post.tokenSignature !== tokenSignature(dest.token, key))
        throw new Error('retry token was not authorized for destination');
      if (post.nextAt <= Date.now()) due.push({ file, post });
      else {
        pending += 1;
        warn(`prototype review ${post.submission.id} still pending`);
      }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') continue;
      warn(`could not retry prototype review from ${entry.name}`);
      pending += 1;
    }
  }
  // A timed-out sweep resumes with the oldest unattempted posts, rather than starving them behind repeated failures.
  due.sort((a, b) => a.post.nextAt - b.post.nextAt);
  const deadline = performance.now() + 150_000;
  for (const { file, post } of due) {
    if (performance.now() >= deadline) {
      pending += 1;
      warn(`prototype review ${post.submission.id} still pending`);
      continue;
    }
    try {
      saveAttempt(file, post);
      const result = await deliver(post, { ...dest, api: post.api });
      if (result.state === 'posted' || result.state === 'existing') {
        rmSync(file, { force: true });
        accepted += 1;
        continue;
      }
      if (result.state === 'failed' && result.status === 404 && (await rejected(post, { ...dest, api: post.api }))) {
        const archive = join(dir, 'rejected');
        mkdirSync(archive, { recursive: true, mode: 0o700 });
        renameSync(file, join(archive, `${post.submission.id}.json`));
        warn(`prototype review ${post.submission.id} archived because the release was rejected`);
        continue;
      }
      if (result.state === 'failed')
        warn(`prototype review ${post.submission.id} still pending (HTTP ${result.status})`);
      else warn(`prototype review ${post.submission.id} still pending`);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') continue;
      warn(`could not retry prototype review ${post.submission.id}`);
    }
    pending += 1;
  }
  return { accepted, pending };
}
