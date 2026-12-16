import type { MemberJob } from '@ogm/contracts';

const pin = /^[a-f0-9]{40}$/u;

type Revisions = { currentRevision: string; upstreamRevision: string };
export type Integration = Revisions & { job: MemberJob; attempt: number };

export function integrations(jobs: MemberJob[], gameId: string): Integration[] {
  return jobs
    .flatMap((job) => {
      const parts = job.idempotencyKey?.split(':');
      if (
        job.gameId !== gameId ||
        (parts?.length !== 6 && (parts?.length !== 7 || parts[6] !== 'retry')) ||
        parts[0] !== 'edit' ||
        parts[1] !== 'external-update' ||
        parts[2] !== gameId ||
        !pin.test(parts[3]!) ||
        !pin.test(parts[4]!) ||
        !/^[1-9]\d*$/u.test(parts[5]!)
      )
        return [];
      const attempt = Number(parts[5]);
      if (!Number.isSafeInteger(attempt)) return [];
      return [{ job, currentRevision: parts[3]!, upstreamRevision: parts[4]!, attempt }];
    })
    .sort((a, b) => b.job.updatedAt.localeCompare(a.job.updatedAt));
}

export function integrationKey(gameId: string, revisions: Revisions, existing: Integration[], retry = false): string {
  const prior = existing.filter(
    (item) =>
      item.currentRevision === revisions.currentRevision && item.upstreamRevision === revisions.upstreamRevision,
  );
  const attempt = Math.max(0, ...prior.map((item) => item.attempt)) + 1;
  return `edit:external-update:${gameId}:${revisions.currentRevision}:${revisions.upstreamRevision}:${attempt}${retry ? ':retry' : ''}`;
}
