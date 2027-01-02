import { randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { ReviewSubmission } from '@ogm/contracts';
import { CommandError, UsageError, type GmContext } from './command.js';
import { putBlob } from './blobs.js';

type ReviewAttachment = { index: number; bytes: Buffer; mime: string };

export async function submitReviewRelay(
  root: string,
  slug: string,
  token: string,
  submission: ReviewSubmission,
  attachments: ReviewAttachment[] = [],
): Promise<string> {
  const directory = join(root, '.gm', 'preview');
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  const id = randomUUID();
  const requestFile = join(directory, `${id}.json`);
  const responseFile = join(directory, `${id}.response`);
  try {
    for (const attachment of attachments)
      writeFileSync(join(directory, `${id}.${attachment.index}.media`), attachment.bytes, { mode: 0o600, flag: 'wx' });
    writeFileSync(
      `${requestFile}.tmp`,
      JSON.stringify({
        state: 'pending',
        kind: 'review',
        token,
        ticket: submission.ticket,
        slug,
        sha: submission.sha,
        branch: 'main',
        submission,
        attachments: attachments.map(({ index, mime }) => ({ index, mime })),
      }),
      { mode: 0o600, flag: 'wx' },
    );
    renameSync(`${requestFile}.tmp`, requestFile);
    const deadline = Date.now() + 300_000;
    while (Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 250));
      let result: {
        state?: string;
        id?: string;
        round?: number;
        error?: string;
        tokenGame?: string;
        requestedGame?: string;
      };
      try {
        result = JSON.parse(readFileSync(responseFile, 'utf8')) as typeof result;
      } catch {
        continue;
      }
      if (result.state === 'failed') {
        if (result.error === 'game_mismatch')
          throw new CommandError(
            `game_mismatch: token game ${result.tokenGame}, requested game ${result.requestedGame}`,
          );
        if (result.error === 'preview_not_found')
          throw new CommandError(
            'preview_not_found: the creator has no build of this commit to play; run gm preview, then post the round again',
          );
        throw new CommandError(result.error || 'review submission refused');
      }
      if (result.state === 'done' && result.id === submission.id && Number.isInteger(result.round))
        return JSON.stringify({ id: result.id, round: result.round });
    }
    throw new CommandError('review submission timed out waiting for the host relay');
  } finally {
    for (const attachment of attachments) rmSync(join(directory, `${id}.${attachment.index}.media`), { force: true });
    rmSync(`${requestFile}.tmp`, { force: true });
    rmSync(requestFile, { force: true });
    rmSync(responseFile, { force: true });
  }
}

export async function submitDaemonReview(
  ctx: GmContext,
  slug: string,
  submission: ReviewSubmission,
  attachments: ReviewAttachment[],
) {
  if (submission.media.some((media) => media.kind === 'audio'))
    throw new CommandError('mock audio requires a ticket-scoped preview credential');
  if (!ctx.blobApi) throw new UsageError('no daemon upload configuration', 'run inside a configured worker workspace');
  for (const attachment of attachments) {
    const media = submission.media[attachment.index]!;
    await putBlob(ctx, attachment.bytes, media.ref.slice(7), attachment.mime);
  }
  const secret = readFileSync(ctx.blobApi.secretFile, 'utf8').trim();
  if (!secret) throw new CommandError('daemon hook secret is empty');
  const response = await fetch(
    `${ctx.blobApi.url.replace(/\/+$/, '')}/internal/games/${encodeURIComponent(slug)}/review-rounds`,
    {
      method: 'POST',
      headers: { authorization: `Bearer ${secret}`, 'content-type': 'application/json' },
      body: JSON.stringify(submission),
      signal: AbortSignal.timeout(20_000),
    },
  );
  const body = await response.text();
  if (!response.ok) throw new CommandError(`review post failed (HTTP ${response.status}): ${body}`);
  return body;
}
