import type { StoreApi } from 'zustand';

import { api } from '../../lib/api/client';
import { applyChange, undoChange } from '../editor/chat-change/apply';
import { changeLine, onlyAsks, spokenLine } from '../editor/chat-change/decide';
import { changeEditor } from './context-draft';
import type { GameConversationTurn } from './game-conversation-turns';
import type { threadPaths } from './game-conversation-paths';

type Thread = {
  store: StoreApi<{ turns: GameConversationTurn[]; takesChanges?: boolean }>;
  paths: ReturnType<typeof threadPaths>;
  viewerId: string;
  /** The chat's own key, under which the open editor offers its settings. */
  settingsKey?: string;
  accept(turn: GameConversationTurn): void;
};

const REPORTS = 3;
const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** The settings a chat changes in the editor that is open on this page. */
export function settingsChanges({ store, paths, viewerId, settingsKey, accept }: Thread) {
  const making = new Set<string>();
  const post = (turn: GameConversationTurn, json: object) =>
    api<GameConversationTurn>(paths.change(turn.id), { method: 'POST', expectedUserId: viewerId, json });

  /** For the next page: without it the change would look as if it had never been made. */
  async function report(turn: GameConversationTurn) {
    for (let attempt = 1; attempt <= REPORTS; attempt += 1) {
      try {
        await post(turn, { changed: turn.changed });
        return;
      } catch {
        await pause(attempt * 2_000);
      }
    }
  }

  async function make(turn: GameConversationTurn, pressed: boolean) {
    const editor = changeEditor(settingsKey);
    if (!editor || !turn.change?.length || turn.changed || making.has(turn.id)) return;
    making.add(turn.id);
    try {
      const changed = await applyChange(editor, turn.change, pressed).catch(() => undefined);
      if (!changed) return;
      accept({ ...turn, changed });
      void report({ ...turn, changed });
    } finally {
      making.delete(turn.id);
    }
  }

  return {
    /** Whether a message can say that this page changes settings. */
    canChange: () => Boolean(store.getState().takesChanges && changeEditor(settingsKey)),
    /** Only for the answer to a message this page has just sent. */
    makeNow: (turn: GameConversationTurn) => (onlyAsks(turn.message) ? Promise.resolve() : make(turn, false)),
    press: (turn: GameConversationTurn) => make(turn, true),
    async undo(turn: GameConversationTurn) {
      const editor = changeEditor(settingsKey);
      if (editor && turn.changed) await undoChange(editor, turn.changed);
    },
    /** Starts work with the words of the message. */
    makeTask: async (turn: GameConversationTurn) => accept(await post(turn, { task: true })),
    /** What a voice says after the reply. */
    spoken({ change, changed, proposal }: GameConversationTurn): string | undefined {
      if (!change || (!change.length && proposal)) return undefined;
      const editor = changeEditor(settingsKey);
      const open = editor && { controls: editor.controls, doc: editor.sessionStore.getState().doc };
      return spokenLine(changeLine({ change, changed }, open));
    },
  };
}
