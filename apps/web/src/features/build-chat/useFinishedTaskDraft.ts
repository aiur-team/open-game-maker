import { useCallback, useLayoutEffect, useRef } from 'react';
import type { AiurComposer, ComposerAttachment } from '@aiur/conversation';
import type { MemberJob } from '@ogm/contracts';

import { useSession } from '../../lib/api/session';
import { restoreComposerDraft } from './composer-attachments';
import { isTerminal } from './jobs';

type Draft = { scope: string; text: string; attachments: ComposerAttachment[] };

/** Carry an unsent draft when the live worker chat switches to its finished-task answerer. */
export function useFinishedTaskDraft(job: MemberJob | undefined, streamId: string | undefined) {
  const viewerId = useSession().data?.user?.id;
  const scope = viewerId && streamId ? JSON.stringify([viewerId, streamId]) : undefined;
  const terminal = Boolean(job && job.id === streamId && isTerminal(job.state));
  const composerRef = useRef<AiurComposer>(null);
  const pending = useRef<Draft>(undefined);

  useLayoutEffect(() => {
    if (terminal || !scope) return;
    pending.current = undefined;
    return () => {
      // The layout cleanup precedes the composer's passive cleanup, which clears the external ref.
      const element = composerRef.current;
      if (element && !element.hasAttribute('aria-busy'))
        pending.current = { scope, text: element.value, attachments: element.attachments };
    };
  }, [scope, terminal]);

  const restoreDraft = useCallback(
    (element: AiurComposer) => {
      const draft = pending.current;
      pending.current = undefined;
      if (draft && draft.scope === scope) restoreComposerDraft(element, draft.text, draft.attachments);
    },
    [scope],
  );

  return { viewerId, composerRef, restoreDraft };
}
