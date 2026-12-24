import type { RecentTicketAnswer } from './review-conversation-target';

type PreviewAnswer = Extract<RecentTicketAnswer, { kind: 'round' | 'preview' }>;

function key(creatorId: string, sessionId: string | undefined, gameId: string, ticket: string) {
  return `ogm:preview-history:${JSON.stringify([creatorId, sessionId ?? 'none', gameId, ticket])}`;
}

export function readPreviewHistory(
  creatorId: string,
  sessionId: string | undefined,
  gameId: string,
  ticket: string,
): PreviewAnswer[] {
  try {
    const value: unknown = JSON.parse(sessionStorage.getItem(key(creatorId, sessionId, gameId, ticket)) ?? '[]');
    if (!Array.isArray(value)) return [];
    return value.filter(
      (item): item is PreviewAnswer =>
        item &&
        item.kind === 'preview' &&
        typeof item.id === 'string' &&
        typeof item.title === 'string' &&
        typeof item.choice === 'string',
    );
  } catch {
    return [];
  }
}

export function rememberPreviewHistory(
  creatorId: string,
  sessionId: string | undefined,
  gameId: string,
  ticket: string,
  answer: PreviewAnswer,
) {
  try {
    const previous = readPreviewHistory(creatorId, sessionId, gameId, ticket).filter((item) => item.id !== answer.id);
    sessionStorage.setItem(key(creatorId, sessionId, gameId, ticket), JSON.stringify([...previous, answer]));
  } catch {
    /* Persistence is best effort. */
  }
}
