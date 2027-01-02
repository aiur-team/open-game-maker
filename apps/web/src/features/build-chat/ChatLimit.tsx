import { useEffect, useState } from 'react';

import { usePanelNavigation } from '../editor/panel-navigation';
import { LimitReachedSheet } from '../energy/LimitReached';
import { clearSavedRequest, readSavedRequest, saveRefusedRequest } from '../energy/saved-request';
import { ownWords, savedRequestScope } from './edit';
import type { GameConversationTurn } from './game-conversation-turns';

type Chat = { gameId: string; branchId: string };
const scopeOf = (chat: Chat) => savedRequestScope(chat, undefined, undefined);

/** The request that was refused for minerals, once agents start again. It waits in the message box (#2255). */
export function readyRequest(chat: Chat | undefined): string | undefined {
  const saved = chat && readSavedRequest(scopeOf(chat));
  return saved && Date.parse(saved.resetsAt) <= Date.now() ? saved.text : undefined;
}

/**
 * The "Out of Minerals" sheet over a game's own chat (docs/design/ux-canvas/project/LimitReached.dc.html, #5031), while
 * the newest request is one that was refused for that.
 */
export function ChatLimit({ gameId, branchId, turns }: Chat & { turns: readonly GameConversationTurn[] }) {
  const { closeChat } = usePanelNavigation();
  const [closed, setClosed] = useState<string>();
  const newest = turns.at(-1);
  const { id, message = '', admissionResetsAt: resetsAt } = newest ?? {};
  const isOut = newest?.admissionError === 'energy_limit_reached' && Date.parse(resetsAt ?? '') > Date.now();
  const request = ownWords(message);
  const scope = scopeOf({ gameId, branchId });
  /* Something else was asked since, and answered. */
  const isPast = Boolean(newest?.reply) && newest?.admissionError !== 'energy_limit_reached';
  useEffect(() => {
    if (isOut) saveRefusedRequest(scope, { text: request, resetsAt: resetsAt! });
    else if (isPast) clearSavedRequest(scope);
  }, [isOut, isPast, scope, request, resetsAt]);
  if (!isOut || closed === id) return null;
  const editUrl = `/g/${encodeURIComponent(gameId)}?mode=edit`;
  return (
    <LimitReachedSheet
      resetsAt={resetsAt!}
      request={request}
      remindUrl={editUrl}
      onEditByHand={() => {
        setClosed(id);
        closeChat();
        /* The editor that is open stays as it is, with its scene and version. */
        if (new URLSearchParams(window.location.search).get('mode') !== 'edit') window.location.assign(editUrl);
      }}
      onClose={() => setClosed(id)}
    />
  );
}
