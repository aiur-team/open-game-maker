import { AiurHttpError, type AiurClient, type CreatorAnswer } from '@ogm/aiur-client';

/**
 * Answers a Command in aiur and makes sure that this person's answer is the one that counts. Several people may answer
 * (#4915), and aiur can say 200 to one it already had an answer for: then this refuses like aiur's own conflict.
 */
export async function answerOnce(client: AiurClient, id: string, answer: CreatorAnswer): Promise<void> {
  await client.answerAsCreator(id, answer);
  // An unreadable decision is no proof of a conflict: the answer was accepted.
  const decision = await Promise.resolve()
    .then(() => client.decision(id))
    .catch(() => null);
  const actor = (decision?.active_answer ?? decision?.answer)?.actor as { kind?: string; id?: string } | undefined;
  if (actor?.kind === 'operator' && typeof actor.id === 'string' && actor.id !== answer.principal)
    throw new AiurHttpError(409, 'answered_by_other', 'Somebody else answered first', 'aiur');
}
