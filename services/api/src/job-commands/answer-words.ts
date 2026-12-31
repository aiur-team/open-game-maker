import type { AnswerInput } from './answer.js';

// How an answer reached the Command: the player chose it, the player skipped the question and took the recommendation,
// or the provisional default answered it after the wait. The source is what the decision history records as `origin`.
export type AnswerSource = 'player' | 'skip' | 'default';

// The sentence aiur keeps beside the answer.
export function rationale(
  source: AnswerSource,
  label: string | undefined,
  review?: string,
  channel: AnswerInput['channel'] = 'chat',
): string {
  if (source === 'default') return `Provisional default after the answer window passed without a reply: '${label}'`;
  if (source === 'skip') return `Creator skipped the question and took the recommendation '${label}'`;
  const chose = `Creator ${label === undefined ? 'picked none of the options' : `chose '${label}'`} ${channel === 'voice' ? 'in two-way voice' : 'in the build chat'}`;
  return review === undefined ? chose : `${chose}. ${review}`;
}

// aiur's answer: the option with a review's map beside it, or the map alone when nothing was picked.
export function answerOf(option: string | undefined, response: string | undefined) {
  if (option === undefined) return { response: response! };
  return response === undefined ? { option } : { option, response };
}
