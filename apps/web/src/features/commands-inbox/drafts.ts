import { useQuery } from '@tanstack/react-query';
import { useCallback, useEffect } from 'react';
import { create } from 'zustand';

import type { GameCommand, ReviewDraftDeck, ReviewDraftsPage } from '@ogm/contracts';
import type { ReviewCardDraft } from '../worker-builds/ReviewCard';

import { api } from '../../lib/api/client';
import { withDeadline } from '../../lib/api/deadline';
import { deckReducer, initialDeck, type DeckAction, type DeckState } from './review';

// Every review's votes are a draft until the deck answers the Command. Moving to the next question, back to the rows
// or out to the game keeps each deck's votes and reasons, so the drafts live outside the deck that edits them, and each
// vote is saved on the server as it is cast (#631) so a reload or another device keeps them too.
// A Command reopened at a new version is a new question: its key carries the version, so an old draft never answers
// it.
export type ReviewDraft = {
  deck: DeckState;
  sent: boolean;
  picture?: string;
  /** Every option's note as typed. The server keeps a note only with its option's vote, so the rest stay in this tab. */
  notes?: Record<string, string>;
  sentChoice?: string;
  pendingToken?: string;
  sendFailed?: boolean;
};

type DraftStore = { drafts: Record<string, ReviewDraft> };

const useDraftStore = create<DraftStore>()(() => ({ drafts: {} }));

const EMPTY: ReviewDraft = { deck: initialDeck(), sent: false };

export function draftKey(command: Pick<GameCommand, 'command_id' | 'version'>): string {
  return `${command.command_id}:${command.version}`;
}

export function useReviewDraft(command: GameCommand): ReviewDraft {
  return useDraftStore((store) => store.drafts[draftKey(command)] ?? EMPTY);
}

// The deck's reducer, run on the stored draft: the same actions the deck dispatched before drafts outlived it.
export function useDeckDraft(command: GameCommand): [DeckState, (action: DeckAction) => void] {
  const key = draftKey(command);
  const { deck } = useReviewDraft(command);
  const dispatch = useCallback(
    (action: DeckAction) =>
      useDraftStore.setState((store) => {
        const draft = store.drafts[key] ?? EMPTY;
        return {
          drafts: {
            ...store.drafts,
            [key]: {
              ...draft,
              ...(action.type === 'undo' ? { sendFailed: false } : {}),
              deck: deckReducer(draft.deck, action),
            },
          },
        };
      }),
    [key],
  );
  return [deck, dispatch];
}

// A response may arrive after the deck was closed or the signed-in creator changed.
export function beginDeckSend(command: GameCommand): string {
  saveUnsaved();
  const key = draftKey(command);
  const token = crypto.randomUUID();
  useDraftStore.setState((store) => {
    const draft = store.drafts[key] ?? EMPTY;
    return {
      drafts: {
        ...store.drafts,
        [key]: { ...draft, pendingToken: token, sendFailed: false, deck: deckReducer(draft.deck, { type: 'sending' }) },
      },
    };
  });
  return token;
}

export function finishDeckSend(command: GameCommand, token: string, choice?: string): boolean {
  const key = draftKey(command);
  let matched = false;
  useDraftStore.setState((store) => {
    const draft = store.drafts[key];
    if (!draft || draft.pendingToken !== token) return store;
    matched = true;
    return {
      drafts: {
        ...store.drafts,
        [key]: {
          ...draft,
          pendingToken: undefined,
          ...(choice === undefined ? { sendFailed: true } : { sent: true, sentChoice: choice, sendFailed: false }),
          deck: deckReducer(draft.deck, { type: 'sent' }),
        },
      },
    };
  });
  return matched;
}

// The picture screen keeps its tentative choice when the creator skips and returns. Its choice stays separate from
// the deck's votes so visiting the same Command from another entry point cannot count an unsent choice as a vote.
export function usePictureChoiceDraft(command: GameCommand): [string | undefined, (optionId: string) => void] {
  const key = draftKey(command);
  const { picture } = useReviewDraft(command);
  const select = useCallback(
    (optionId: string) =>
      useDraftStore.setState((store) => ({
        drafts: { ...store.drafts, [key]: { ...(store.drafts[key] ?? EMPTY), picture: optionId } },
      })),
    [key],
  );
  return [picture, select];
}

// Whether this question's answer already went out: the screen then shows it as sent instead of a deck to answer again.
export function useIsSent(command: GameCommand | undefined): boolean {
  return useDraftStore((store) => (command === undefined ? false : (store.drafts[draftKey(command)]?.sent ?? false)));
}

/** How many of these questions still wait for an answer: one this tab already sent stays listed until aiur marks it. */
export function useWaitingCount(commands: readonly GameCommand[]): number {
  return useDraftStore((store) => commands.filter((command) => !store.drafts[draftKey(command)]?.sent).length);
}

export function useSentChoice(command: GameCommand | undefined): string | undefined {
  return useDraftStore((store) => (command ? store.drafts[draftKey(command)]?.sentChoice : undefined));
}

export function useDeckSendStatus(command: GameCommand | undefined): 'pending' | 'failed' | 'idle' {
  return useDraftStore((store) => {
    const draft = command ? store.drafts[draftKey(command)] : undefined;
    return draft?.pendingToken ? 'pending' : draft?.sendFailed ? 'failed' : 'idle';
  });
}

export function markSent(command: GameCommand, sentChoice?: string): void {
  const key = draftKey(command);
  useDraftStore.setState((store) => {
    const draft = store.drafts[key] ?? EMPTY;
    return { drafts: { ...store.drafts, [key]: { ...draft, sent: true, sentChoice } } };
  });
}

// Changing a saved answer: the deck starts untouched rather than from the votes already sent. The answer stays sent
// until a new one goes out, so leaving mid-change keeps the question answered.
export function reopenDraft(command: GameCommand): boolean {
  const key = draftKey(command);
  let reopened = false;
  useDraftStore.setState((store) => {
    const draft = store.drafts[key] ?? EMPTY;
    if (draft.pendingToken) return store;
    reopened = true;
    return {
      drafts: {
        ...store.drafts,
        [key]: { ...draft, deck: initialDeck(), picture: undefined, notes: undefined, sendFailed: false },
      },
    };
  });
  return reopened;
}

// A row's state in the inbox: untouched, started (some cards judged) or sent.
export function draftState(draft: ReviewDraft): 'open' | 'draft' | 'sent' {
  if (draft.sent) return 'sent';
  return draft.deck.cards.length > 0 || draft.picture !== undefined ? 'draft' : 'open';
}

/** Store the shared review card in the existing server draft format. */
export function keepCardDraft(gameId: string, command: GameCommand, draft: ReviewCardDraft) {
  const key = draftKey(command);
  const before = useDraftStore.getState().drafts[key] ?? EMPTY;
  const cards: DeckState['cards'] = command.options.flatMap(({ id }) => {
    const vote = draft.votes[id];
    if (!vote) return [];
    const note = draft.notes[id]?.trim();
    const reason = vote === 'changes' ? ['Needs changes', note].filter(Boolean).join(': ') : note;
    return [
      {
        optionId: id,
        verdict: vote === 'up' ? ('like' as const) : ('dislike' as const),
        ...(reason ? { reason } : {}),
      },
    ];
  });
  const next = {
    ...before,
    deck: { ...before.deck, cards, note: draft.note, reReview: draft.again, reason: null },
    picture: undefined,
    notes: draft.notes,
  };
  if (JSON.stringify(next) === JSON.stringify(before)) return;
  useDraftStore.setState((store) => ({ drafts: { ...store.drafts, [key]: next } }));
  const votes = ({ deck }: ReviewDraft) =>
    JSON.stringify([deck.reReview, deck.cards.map(({ optionId, verdict }) => [optionId, verdict])]);
  if (votes(next) === votes(before)) saveSoon(gameId, command);
  else saveDraft(gameId, command);
}

// The part of a deck the server keeps: the votes and their reasons. An open reason sheet's words are saved once it
// closes onto the card.
function serverDeck(deck: DeckState, picture?: string): ReviewDraftDeck {
  return {
    reReview: deck.reReview,
    ...(deck.note.trim() ? { note: deck.note.trim() } : {}),
    ...(picture === undefined ? {} : { picture }),
    cards: deck.cards.map(({ optionId, verdict, reason }) => ({
      option_id: optionId,
      verdict,
      ...(reason === undefined ? {} : { reason }),
    })),
  };
}

// What the server last holds for each draft, so a render that changed nothing saves nothing. One save of a draft is under
// way at a time, and the next one takes the draft as it is by then, so an older vote never lands after a newer one.
const saved = new Map<string, string>();
type Flight = { signature: string; leaving: boolean; stop: AbortController };
const flights = new Map<string, Flight>();
/** Drafts the server does not have for certain: still being typed, under way, or failed. */
const unsaved = new Map<string, { gameId: string; command: GameCommand; timer?: ReturnType<typeof setTimeout> }>();
const NOTHING = JSON.stringify(serverDeck(initialDeck()));

const draftsPath = (gameId: string) => `/games/${encodeURIComponent(gameId)}/review-drafts`;

/** Words still being typed: one save after a pause instead of one for each letter (#4925). */
const PAUSE_MS = 500;

function saveSoon(gameId: string, command: GameCommand): void {
  const key = draftKey(command);
  clearTimeout(unsaved.get(key)?.timer);
  // Dictation can add its last words when the page is already hidden.
  if (document.visibilityState === 'hidden') return saveDraft(gameId, command, true);
  unsaved.set(key, { gameId, command, timer: setTimeout(() => saveDraft(gameId, command), PAUSE_MS) });
}

/** Saves what the server does not have yet. With `leaving` the page may be gone at once, so the save outlives it. */
function saveUnsaved(leaving = false): void {
  for (const { gameId, command } of [...unsaved.values()]) saveDraft(gameId, command, leaving);
}

/** A note still being typed is saved before its card closes, gives way to another, or goes with the page. */
function useSaveOnLeave(): void {
  useEffect(() => {
    const gone = () => saveUnsaved(true);
    const hidden = () => document.visibilityState === 'hidden' && gone();
    document.addEventListener('visibilitychange', hidden);
    window.addEventListener('pagehide', gone);
    return () => {
      document.removeEventListener('visibilitychange', hidden);
      window.removeEventListener('pagehide', gone);
      // Nobody listens any more when the page goes right after this.
      gone();
    };
  }, []);
}

const currentDeck = (key: string) => {
  const { deck, picture } = useDraftStore.getState().drafts[key] ?? EMPTY;
  return serverDeck(deck, picture);
};

export function saveDraft(gameId: string, command: GameCommand, leaving = false): void {
  const key = draftKey(command);
  clearTimeout(unsaved.get(key)?.timer);
  unsaved.set(key, { gameId, command });
  const deck = currentDeck(key);
  const signature = JSON.stringify(deck);
  const before = flights.get(key);
  // Its end saves what changed meanwhile. A page that is going cannot wait for it, and sends the newest in its place.
  if (before && (!leaving || (before.leaving && before.signature === signature))) return;
  if (!before && (saved.get(key) ?? NOTHING) === signature) return void unsaved.delete(key);
  before?.stop.abort();
  const flight: Flight = { signature, leaving, stop: new AbortController() };
  flights.set(key, flight);
  const ended = (holds: string) => {
    if (flights.get(key) !== flight) return;
    flights.delete(key);
    saved.set(key, holds);
    const typing = unsaved.get(key)?.timer !== undefined;
    if (typing) return;
    // A vote that failed to save stays in this tab's draft, and goes with the next change or on leaving.
    if (JSON.stringify(currentDeck(key)) !== signature) saveDraft(gameId, command);
    else if (holds === signature) unsaved.delete(key);
  };
  void api(`${draftsPath(gameId)}/${encodeURIComponent(key)}`, {
    ...{ method: 'PUT', json: { deck }, signal: flight.stop.signal },
    ...(leaving && { keepalive: true }),
  }).then(
    () => ended(signature),
    () => ended('unknown'),
  );
}

// The server's drafts fill in any question this tab has not touched yet, so votes cast elsewhere come back. A question
// this tab already holds keeps its own state, even with every vote undone: it is newer, and already on its way to the
// server, and a cached page read again on the next visit must not bring old votes back.
export function hydrateDrafts(drafts: ReviewDraftsPage['drafts']): void {
  useDraftStore.setState((store) => {
    const next = { ...store.drafts };
    for (const { key, deck } of drafts) {
      if (next[key] !== undefined) continue;
      saved.set(
        key,
        JSON.stringify({
          reReview: deck.reReview ?? false,
          ...(deck.note ? { note: deck.note } : {}),
          ...(deck.picture === undefined ? {} : { picture: deck.picture }),
          cards: deck.cards,
        }),
      );
      next[key] = {
        sent: false,
        picture: deck.picture,
        deck: {
          ...initialDeck(),
          reReview: deck.reReview ?? false,
          note: deck.note ?? '',
          cards: deck.cards.map(({ option_id, verdict, reason }) => ({
            optionId: option_id,
            verdict,
            ...(reason === undefined ? {} : { reason }),
          })),
        },
      };
    }
    return { drafts: next };
  });
}

// Loads the signed-in creator's drafts for the game once per screen, and saves what is unsaved on leaving it.
export function useServerDrafts(gameId: string) {
  useSaveOnLeave();
  const { data, isPending } = useQuery({
    queryKey: ['review-drafts', gameId],
    queryFn: ({ signal }) =>
      withDeadline(signal, (requestSignal) => api<ReviewDraftsPage>(draftsPath(gameId), { signal: requestSignal })),
    retry: false,
    staleTime: Infinity,
  });
  useEffect(() => {
    if (data?.drafts) hydrateDrafts(data.drafts);
  }, [data]);
  return isPending;
}

// Drafts are the signed-in creator's own: signing out clears them so the next person on the device starts clean.
export function resetReviewDrafts(): void {
  for (const { timer } of unsaved.values()) clearTimeout(timer);
  unsaved.clear();
  useDraftStore.setState({ drafts: {} });
  saved.clear();
  flights.clear();
}
