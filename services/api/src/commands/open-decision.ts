import type { Decision } from '@ogm/aiur-client';
import { publishedPlayLink } from '@ogm/contracts';

export function isOpen(decision: Decision): boolean {
  return (
    ['open', 'pending', 'deferred'].includes(decision.decision_status) && !decision.answer && !decision.active_answer
  );
}

export function needsPublishedPlay(decision: Decision): boolean {
  const context = decision.context?.long_context_markdown ?? '';
  return (
    /\x3c!-- gm-choice-kind:(?:gameplay|rules|feel|controls) -->/i.test(context) ||
    /^(?:gameplay|rules|feel|controls)$/i.test(decision.kind ?? '')
  );
}

export function blockedForMissingPlay(decision: Decision): boolean {
  const context = decision.context?.long_context_markdown ?? '';
  return (
    needsPublishedPlay(decision) &&
    (decision.decision_status === 'pending' ||
      !publishedPlayLink(context.match(/<!-- gm-play-link:([^\s<>]+) -->/)?.[1] ?? ''))
  );
}

export const isDisplayable = (decision: Decision) => isOpen(decision) && !blockedForMissingPlay(decision);
