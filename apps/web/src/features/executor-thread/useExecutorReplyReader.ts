import { useEffect } from 'react';
import { createReplyReader } from '../voice-preferences/reply-reader';
import { useThreadStore } from './thread';

/** Only read new Executor replies while its conversation is open. */
export function useExecutorReplyReader(creatorId: string, open: boolean) {
  useEffect(() => {
    if (!open) return;
    const reader = createReplyReader(0);
    const seen = new Set<string>();
    const initial = useThreadStore.getState();
    let baselined = initial.owner === creatorId && initial.loaded;
    if (baselined) initial.journal.forEach(({ id }) => seen.add(id));
    const unsubscribe = useThreadStore.subscribe((state) => {
      if (state.owner !== creatorId || !state.loaded) return;
      if (!baselined) {
        state.journal.forEach(({ id }) => seen.add(id));
        baselined = true;
        return;
      }
      for (const message of state.journal) {
        if (seen.has(message.id)) continue;
        seen.add(message.id);
        if (message.role !== 'executor' || !message.created_at) continue;
        reader.push({
          id: `executor:${message.id}`,
          actor: 'agent',
          kind: 'text',
          text: message.text,
          at: message.created_at,
        });
      }
    });
    return () => {
      unsubscribe();
      reader.dispose();
    };
  }, [creatorId, open]);
}
