import type { ChangedValue } from '@ogm/contracts/browser';
import type { StoreApi } from 'zustand';

import { api, ApiError } from '../../lib/api/client';
import { UNSAVED_EDITS } from '../../lib/unsaved-edits';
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

/** What a change did, on this device until the server knows it. */
function unsentReport(viewerId: string, turnId: string) {
  const key = `${UNSAVED_EDITS}${viewerId}/changed/${turnId}`;
  const quietly = <T>(work: () => T): T | undefined => {
    try {
      return work();
    } catch {
      // A browser that refuses storage keeps nothing.
      return undefined;
    }
  };
  return {
    keep: (changed: readonly ChangedValue[]) => quietly(() => localStorage.setItem(key, JSON.stringify(changed))),
    forget: () => quietly(() => localStorage.removeItem(key)),
    read: () => quietly(() => JSON.parse(localStorage.getItem(key) ?? 'null') as ChangedValue[] | null) ?? undefined,
  };
}

/** The settings a chat changes in the editor that is open on this page. */
export function settingsChanges({ store, paths, viewerId, settingsKey, accept }: Thread) {
  const making = new Set<string>();
  // A page that closes still sends it.
  const post = (turn: GameConversationTurn, json: object) =>
    api<GameConversationTurn>(paths.change(turn.id), {
      ...{ method: 'POST', expectedUserId: viewerId, json, keepalive: true },
    });
  const open = () => {
    const editor = changeEditor(settingsKey);
    return editor && { controls: editor.controls, next: editor.next, doc: editor.sessionStore.getState().doc };
  };

  /**
   * For other pages: without the report the change would look as if it had never been made, and could be made again. It
   * waits on this device until the server has it, and leaves with the account at sign-out.
   */
  async function report(turn: GameConversationTurn) {
    const unsent = unsentReport(viewerId, turn.id);
    unsent.keep(turn.changed!);
    for (let attempt = 1; attempt <= REPORTS; attempt += 1) {
      try {
        await post(turn, { changed: turn.changed });
        return unsent.forget();
      } catch (error) {
        if (error instanceof ApiError && error.status >= 400 && error.status < 500 && error.status !== 429)
          return unsent.forget();
        await pause(attempt * 2_000);
      }
    }
  }
  store.subscribe(({ turns }) => {
    for (const turn of turns) {
      const changed = turn.change?.length && !turn.changed ? unsentReport(viewerId, turn.id).read() : undefined;
      if (!changed) continue;
      accept({ ...turn, changed });
      return void report({ ...turn, changed });
    }
  });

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
    async undo({ changed }: GameConversationTurn) {
      const editor = changeEditor(settingsKey);
      if (editor && changed) await undoChange(editor, changed);
    },
    /** Starts work with the words of the message. */
    makeTask: async (turn: GameConversationTurn) => accept(await post(turn, { task: true })),
    /** What a voice says after the reply. */
    spoken({ change, changed }: GameConversationTurn): string | undefined {
      return change ? spokenLine(changeLine({ change, changed }, open())) : undefined;
    },
  };
}
