import { ApiError } from '../../lib/api/client';
import { scopeTransport, type ScopeTransport } from './transport';
import type { WizardMemory } from './wizard-memory';

type KeptDraft = { key: string; id: string };

/** The first conversation after a refresh goes on in the draft it was in, while the picks are still the same. */
export function resumingTransport(memory: WizardMemory): ScopeTransport {
  let kept = memory.read<KeptDraft>('draft');
  return {
    ...scopeTransport,
    // Stepping out of the wizard keeps its conversation for the way back; "Start over" closes it.
    async abandonSession(gameId, sessionId) {
      if (memory.read<KeptDraft>('draft')?.id !== sessionId) await scopeTransport.abandonSession(gameId, sessionId);
    },
    async createSession(gameId, choices) {
      const key = JSON.stringify(choices);
      if (kept?.key === key) {
        const { id } = kept;
        const session = await scopeTransport.getSession(gameId, id).catch((error: unknown) => {
          // An expired draft is gone. Any other failure may pass, so keep the draft for the next attempt.
          if (error instanceof ApiError && [403, 404].includes(error.status)) return undefined;
          throw error;
        });
        kept = undefined;
        if (session && session.status !== 'abandoned') return { sessionId: id, jobId: session.chatJobId };
      } else if (kept) {
        void scopeTransport.abandonSession(gameId, kept.id).catch(() => undefined);
        kept = undefined;
      }
      const draft = await scopeTransport.createSession(gameId, choices);
      memory.write('draft', { key, id: draft.sessionId } satisfies KeptDraft);
      return draft;
    },
  };
}
