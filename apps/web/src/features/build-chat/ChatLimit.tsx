import { useEffect, useState, type RefObject } from 'react';
import type { AiurComposer as ComposerElement } from '@aiur/conversation';

import { usePanelNavigation } from '../editor/panel-navigation';
import { LimitReachedSheet } from '../energy/LimitReached';
import { restoreComposerDraft } from './composer-attachments';
import { ownWords } from './edit';
import type { GameConversationTurn } from './game-conversation-turns';

/** The sheets somebody closed, by turn. The chat comes and goes with a task, with Play and with its panel. */
const closedSheets = new Set<string>();
/** The requests that were put back in the box, which somebody may have cleared since. */
const putBack = new Set<string>();

/**
 * The request that was refused for minerals and still waits: nothing was started after it, and nothing was said since
 * agents can start again.
 */
export function waitingRequest(turns: readonly GameConversationTurn[]) {
  const at = turns.map(({ admissionError }) => admissionError).lastIndexOf('energy_limit_reached');
  const turn = turns[at];
  const resetsAt = turn?.admissionResetsAt;
  if (!turn || !resetsAt) return undefined;
  const isPast = turns.slice(at + 1).some(({ jobId, sentAt }) => jobId || Date.parse(sentAt) > Date.parse(resetsAt));
  return isPast ? undefined : { turn, resetsAt, text: ownWords(turn.message) };
}

/**
 * The "Out of Minerals" sheet over a game's own chat (docs/design/ux-canvas/project/LimitReached.dc.html, #5031), while
 * the newest message is one that was refused for that. Once agents start again, the request is back in the empty message
 * box of a chat that opens.
 */
export function ChatLimit(props: {
  gameId: string;
  turns: readonly GameConversationTurn[];
  /** The whole conversation is there. */
  isLoaded: boolean;
  box: RefObject<ComposerElement | null>;
}) {
  const { gameId, turns, isLoaded, box } = props;
  const { closeChat } = usePanelNavigation();
  const [, setClosed] = useState<string>();
  const waiting = waitingRequest(turns);
  const isReady = waiting !== undefined && Date.parse(waiting.resetsAt) <= Date.now();
  const back = isLoaded && isReady ? waiting.turn.id : undefined;
  const text = waiting?.text ?? '';
  useEffect(() => {
    if (back === undefined || !box.current || putBack.has(back)) return;
    putBack.add(back);
    if (!box.current.value) restoreComposerDraft(box.current, text, []);
  }, [back, text, box]);
  if (!isLoaded || !waiting || isReady || waiting.turn !== turns.at(-1)) return null;
  const { id } = waiting.turn;
  if (closedSheets.has(id)) return null;
  const close = () => {
    closedSheets.add(id);
    setClosed(id);
  };
  const editUrl = `/g/${encodeURIComponent(gameId)}?mode=edit`;
  return (
    <LimitReachedSheet
      resetsAt={waiting.resetsAt}
      request={waiting.text}
      remindUrl={editUrl}
      onEditByHand={() => {
        close();
        closeChat();
        /* The editor that is open stays as it is, with its scene and version. */
        if (new URLSearchParams(window.location.search).get('mode') !== 'edit') window.location.assign(editUrl);
      }}
      onClose={close}
    />
  );
}
