import type { AppDeps } from '../app/types.js';
import { NameTaken, createBranch } from '../branches/service.js';

const BRANCH_NAME_MAX = 60;

/** The version that an offer or a takeover goes into, with a number behind its name when that is taken. */
export function createOfferVersion(deps: AppDeps, gameId: string, title: string, userId: string, forkGitSha?: string) {
  const base = [...title.trim()].slice(0, BRANCH_NAME_MAX).join('') || 'Offered change';
  for (let attempt = 1; ; attempt += 1) {
    const suffix = attempt === 1 ? '' : ` ${attempt}`;
    const name = [...base].slice(0, BRANCH_NAME_MAX - suffix.length).join('') + suffix;
    try {
      return createBranch(deps.sqlite, { gameId, name, userId, ...(forkGitSha ? { forkGitSha } : {}) });
    } catch (error) {
      if (!(error instanceof NameTaken) || attempt >= 20) throw error;
    }
  }
}
