import type { Decision } from '@ogm/aiur-client';

export function verdictOptionNotes(decision: Decision, response: unknown): string[] {
  if (!response || typeof response !== 'object' || !('answers' in response) || !Array.isArray(response.answers))
    return [];
  return response.answers.flatMap((item: unknown) => {
    if (!item || typeof item !== 'object') return [];
    const note =
      'note' in item && typeof item.note === 'string'
        ? item.note
        : 'reason' in item && typeof item.reason === 'string'
          ? item.reason
          : '';
    if (!note.trim()) return [];
    const id = 'option_id' in item && typeof item.option_id === 'string' ? item.option_id : '';
    if ('verdict' in item && item.verdict === 'dislike' && ['needs_work', 'kill'].includes(id)) return [];
    const label = decision.options?.find((option) => option.id === id)?.label ?? id;
    return [label ? `${label}: ${note.trim()}` : note.trim()];
  });
}

/** The account behind an answer a person gave; an answer from anything else has none. */
export function operatorId(actor: unknown): string | undefined {
  if (!actor || typeof actor !== 'object' || !('kind' in actor) || actor.kind !== 'operator') return undefined;
  return 'id' in actor && typeof actor.id === 'string' ? actor.id : undefined;
}
