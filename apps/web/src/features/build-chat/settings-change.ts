import { isThingStep, type ChangedThings, type ChangedValue, type OfferedStep } from '@ogm/contracts/browser';
import type { StoreApi } from 'zustand';

import { api, ApiError } from '../../lib/api/client';
import { UNSAVED_EDITS } from '../../lib/unsaved-edits';
import { applyChange, undoChange, type ChangeEditor } from '../editor/chat-change/apply';
import { applyThings } from '../editor/chat-change/apply-things';
import { changeLine, onlyAsks, spokenLine } from '../editor/chat-change/decide';
import { changeEditor } from './context-draft';
import { chosen, whichOne } from './which-one';
import type { GameConversationTurn } from './game-conversation-turns';
import type { threadPaths } from './game-conversation-paths';

type Thread = {
  store: StoreApi<{ turns: GameConversationTurn[]; takesChanges?: boolean; takesThings?: boolean }>;
  paths: ReturnType<typeof threadPaths>;
  viewerId: string;
  /** The chat's own key, under which the open editor offers its settings. */
  settingsKey?: string;
  accept(turn: GameConversationTurn): void;
};

type Changed = ChangedValue | ChangedThings;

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
    keep: (changed: readonly Changed[]) => quietly(() => localStorage.setItem(key, JSON.stringify(changed))),
    forget: () => quietly(() => localStorage.removeItem(key)),
    read: () => quietly(() => JSON.parse(localStorage.getItem(key) ?? 'null') as Changed[] | null) ?? undefined,
  };
}

/** The settings a chat changes in the editor that is open on this page. */
export function settingsChanges({ store, paths, viewerId, settingsKey, accept }: Thread) {
  const making = new Set<string>();
  /* How many steps Undo had before a step for placed things: its Undo stays while that step is the last one. */
  const before = new Map<string, number>();
  const thingsUndo = (editor: ChangeEditor | undefined, turn: GameConversationTurn) => {
    const depth = before.get(turn.id);
    return depth !== undefined && editor?.history?.depth() === depth + 1 ? editor.history : undefined;
  };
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
      const [first] = turn.change;
      if (first && isThingStep(first)) {
        const { things, history } = editor;
        const depth = history?.depth();
        const did = things && depth !== undefined ? await applyThings(things(), first) : undefined;
        if (!did) return;
        // Where nothing changed, Undo would take back something else.
        if (did.ids.length) before.set(turn.id, depth!);
        accept({ ...turn, changed: [did] });
        return void report({ ...turn, changed: [did] });
      }
      const changed = await applyChange(editor, turn.change as OfferedStep[], pressed).catch(() => undefined);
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
    /** Whether it can also say that this page changes placed things (#4482). */
    canThings: () => Boolean(store.getState().takesThings && changeEditor(settingsKey)?.things),
    /** The things "Which one?" offers, and the step made for the one that was tapped. */
    whichOne: (turn: GameConversationTurn) => whichOne(changeEditor(settingsKey), turn),
    choose: (turn: GameConversationTurn, id: string) => make(chosen(turn, id), true),
    /** Whether the top bar's Undo would take back just this turn's step for placed things. */
    canUndoThings: (turn: GameConversationTurn) => Boolean(thingsUndo(changeEditor(settingsKey), turn)),
    /** Only for the answer to a message this page has just sent. */
    makeNow: (turn: GameConversationTurn) => (onlyAsks(turn.message) ? Promise.resolve() : make(turn, false)),
    press: (turn: GameConversationTurn) => make(turn, true),
    async undo({ id, changed }: GameConversationTurn) {
      const editor = changeEditor(settingsKey);
      const [first] = changed ?? [];
      if (first && 'did' in first) return thingsUndo(editor, { id } as GameConversationTurn)?.undo();
      if (editor && changed) await undoChange(editor, changed as ChangedValue[]);
    },
    /** Starts work with the words of the message. */
    makeTask: async (turn: GameConversationTurn) => accept(await post(turn, { task: true })),
    /** What a voice says after the reply. */
    spoken({ change, changed }: GameConversationTurn): string | undefined {
      // A step for placed things has the reply's own words only.
      if (!change || change.some(isThingStep)) return undefined;
      return spokenLine(changeLine({ change: change as OfferedStep[], changed: changed as ChangedValue[] }, open()));
    },
  };
}
