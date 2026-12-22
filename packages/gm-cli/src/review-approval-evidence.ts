import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import type { ReviewSubmission } from '@ogm/contracts';
import {
  activeApprovals,
  git,
  readApprovals,
  scopeApproval,
  unchangedApprovals,
  type Approval,
} from './approved-decisions.js';
import { CommandError } from './command.js';
import { resolveContainedPath } from './context.js';
import { approvedStateReceipt } from './look/approved-state-receipt.js';
import { sha256 } from './look/scope.js';

export type ScreenLock = Approval & { approved_state: NonNullable<Approval['approved_state']> };

export function reviewScreenLocks(
  root: string,
  game: string,
  ticket: string,
  identifiers: string[],
  candidatePaths?: string[],
  trustedRef?: string,
): ScreenLock[] {
  let base = trustedRef;
  if (!base) {
    try {
      base = git(root, ['rev-parse', '--verify', 'origin/main^{commit}']).trim();
    } catch {
      base = undefined;
    }
  }
  const current = readApprovals(root, game, trustedRef);
  if (base && !trustedRef) unchangedApprovals(readApprovals(root, game, base), current);
  const changed =
    candidatePaths ?? (base && !trustedRef ? git(root, ['diff', '--name-only', '-z', base]).split('\0') : []);
  const screens = activeApprovals(current).filter((record): record is ScreenLock => !!record.approved_state);
  const matching = screens.filter((record) => {
    const { ticket: ownerTicket, approved_state: state } = record;
    return (
      String(ownerTicket) === ticket ||
      identifiers.includes(state.screen) ||
      identifiers.includes(state.scenario) ||
      scopeApproval(root, game, changed, record, trustedRef)
    );
  });
  // A visual round on a game with locks and no independently discoverable paths needs explicit screen evidence.
  return matching.length || changed.some(Boolean) ? matching : screens;
}

export function comparisonReceipt(document: Buffer, png: Buffer, head: string | undefined, screen?: string) {
  const receipt = approvedStateReceipt.safeParse(JSON.parse(document.toString('utf8')));
  if (
    !receipt.success ||
    !receipt.data.passed ||
    (screen && receipt.data.screen !== screen) ||
    receipt.data.candidateHead !== head ||
    receipt.data.pngSha256 !== sha256(png)
  )
    throw new CommandError(
      'approved_comparison needs a passing gm check approved-state receipt for this screen, PNG and head',
    );
  return receipt.data;
}

export function requireScreenComparisons(locks: ScreenLock[], receipts: ReturnType<typeof comparisonReceipt>[]) {
  for (const { id, answer_source: source, approved_state: state } of locks) {
    if (
      !receipts.some(
        (receipt) =>
          receipt.decision === id &&
          receipt.screen === state.screen &&
          receipt.approvedHead === state.head &&
          receipt.approvedStill === state.still &&
          receipt.approvalSource === source &&
          receipt.elements.length === state.elements.length &&
          state.elements.every(({ id: element }) => receipt.elements.includes(element)),
      )
    )
      throw new CommandError(
        `review needs an approved-state comparison sheet and matching receipt for ${state.screen} (${id})`,
      );
  }
}

export async function verifyReviewSubmissionComparisons(
  root: string,
  game: string,
  cwd: string,
  round: ReviewSubmission,
  screen?: string,
) {
  if (round.category === 'sound' || round.track === 'prototype-publish') return new Set<string>();
  const identifiers = [
    round.track,
    ...(screen ? [screen] : []),
    ...round.media.flatMap((item) => (item.kind === 'build' && item.scenario ? [item.scenario] : [])),
  ];
  const locks = reviewScreenLocks(root, game, round.ticket, identifiers);
  if (!locks.length) return new Set<string>();
  const receipts = await Promise.all(
    round.media.flatMap((media) => {
      if (media.kind !== 'still' || media.slot || !media.ref.startsWith('file:') || !media.ref.endsWith('.png'))
        return [];
      const path = resolve(cwd, media.ref.slice(5));
      return [
        (async () => {
          const proofPath = await resolveContainedPath(root, `${path}.json`).catch(() => undefined);
          if (!proofPath) return [];
          const stillPath = await resolveContainedPath(root, path);
          if (!stillPath) return [];
          return [
            {
              ref: media.ref,
              proof: comparisonReceipt(await readFile(proofPath), await readFile(stillPath), round.sha),
            },
          ];
        })(),
      ];
    }),
  );
  const verified = receipts.flat();
  requireScreenComparisons(
    locks,
    verified.map(({ proof }) => proof),
  );
  return new Set(verified.map(({ ref }) => ref));
}
