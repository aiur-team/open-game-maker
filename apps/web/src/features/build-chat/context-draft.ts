import { create } from 'zustand';

import type { EditorContext } from '@ogm/contracts/browser';

import type { AssetBrowserItem } from '../../components/glass';
import type { ChangeEditor } from '../editor/chat-change/apply';
import type { Heard } from '../editor/point/trail';
import {
  editorAssetDraftKey,
  readChatAssets,
  removeChatAssets,
  restoreChatAssets,
  stageChatAssets,
  useChatAssets,
  type ChatAsset,
} from './asset-draft';

/** What of the editor can be taken off a message: the selection, the changes, the test fights and the picture of them. */
export type ContextPart = 'selected' | 'changes' | 'play' | 'pointed' | 'picture';
export type ContextChip = {
  part: ContextPart;
  label: string;
  image?: string;
  /** The selected thing as `asset-draft` would attach it. */
  asset?: string;
  /** Changes when the part does. A part that was taken off is back then. */
  state: string;
  /** A thing pointed at in the game carries its number; an area of them carries none (#4467). */
  no?: number;
};
type Offer = {
  chips: readonly ContextChip[];
  /** The context as it is now, without some parts. */
  read(without: ReadonlySet<ContextPart>, heard?: Heard): EditorContext;
  /** Takes the picture of the chip `picture`: what is on the canvas now (#4444). */
  picture?(): Promise<File | undefined>;
  /** The editor whose settings the chat can change. */
  editor?: ChangeEditor;
  /** The running game can be pointed at from the message box, until the message goes. */
  point?: { hold?: () => (resume: boolean) => void; sent(heard?: Heard): void };
};
type Removed = Partial<Record<ContextPart, string>>;

/** How the editor of a game reaches its chat. */
export type EditorChat = {
  onAttachAssets?(assets: readonly AssetBrowserItem[]): void;
  /** The chat whose messages say what is open in the editor. */
  chatKey?: string;
};
export function editorChat(gameId: string, branchId: string): EditorChat {
  const chatKey = editorAssetDraftKey(gameId, branchId);
  return { chatKey, onAttachAssets: (assets) => stageChatAssets(chatKey, assets) };
}

const offers = create<Record<string, Offer | undefined>>()(() => ({}));
/** The chats that send a context. The others show nothing that would stay behind. */
const senders = create<Record<string, number | undefined>>()(() => ({}));
const removals = create<Record<string, Removed | undefined>>()(() => ({}));
const none: readonly ContextChip[] = [];
const isOff = (removed: Removed | undefined, { part, state }: ContextChip) => removed?.[part] === state;
const SUBJECTS: readonly ContextPart[] = ['selected', 'pointed', 'play'];
/** What was not taken off. A picture is of a subject: without one left it does not go by itself. */
function stillOn(chips: readonly ContextChip[], removed: Removed | undefined): readonly ContextChip[] {
  const on = chips.filter((chip) => !isOff(removed, chip));
  return on.some(({ part }) => SUBJECTS.includes(part)) ? on : on.filter(({ part }) => part !== 'picture');
}

/** The open editor says what a message of this chat can carry, until the returned function is called. */
export function offerContext(key: string, offer: Offer): () => void {
  offers.setState({ [key]: offer });
  return () => {
    if (offers.getState()[key] === offer) offers.setState({ [key]: undefined });
  };
}

/** The open editor of this chat, for a change of its settings. */
export const changeEditor = (key: string | undefined) =>
  key === undefined ? undefined : offers.getState()[key]?.editor;
/** How the message box points at the running game, when it can. */
export const usePointOffer = (key: string) => offers((state) => state[key]?.point);
export const useChangeEditor = (key: string | undefined) =>
  offers((state) => (key === undefined ? undefined : state[key]?.editor));

/** This chat sends the context, until the returned function is called. */
export function sendsContext(key: string): () => void {
  const count = (by: number) => senders.setState((state) => ({ [key]: (state[key] ?? 0) + by }));
  count(1);
  return () => count(-1);
}

export function useContextChips(key: string): readonly ContextChip[] {
  const isSent = senders((state) => state[key]);
  const chips = offers((state) => (isSent ? state[key]?.chips : undefined)) ?? none;
  const removed = removals((state) => state[key]);
  return stillOn(chips, removed);
}

/** Whether something waits over the words of this chat, which makes its message bar taller. */
export function useHasChips(key = ''): boolean {
  const chips = useContextChips(key);
  return useChatAssets(key).length > 0 || chips.length > 0;
}

/** Leaves a part out of the next message. */
export function removeContextPart(key: string, part: ContextPart): void {
  const chip = offers.getState()[key]?.chips.find((chip) => chip.part === part);
  if (chip) removals.setState((state) => ({ [key]: { ...state[key], [part]: chip.state } }));
}

/**
 * The context for the message that is sent now. Once it `goes`, what was taken off is back for the next one; `putBack` is
 * for a message that returns to the box.
 */
export function takeContext(
  key: string | undefined,
  heard?: Heard,
): {
  context?: EditorContext;
  /** Takes the picture, where one goes. Ask before it `goes`. */
  picture?(): Promise<File | undefined>;
  goes(): void;
  putBack(): void;
} {
  const offer = key === undefined ? undefined : offers.getState()[key];
  if (key === undefined || !offer) return { goes() {}, putBack() {} };
  const removed = removals.getState()[key];
  const without = new Set(offer.chips.filter((chip) => isOff(removed, chip)).map(({ part }) => part));
  return {
    context: offer.read(without, heard),
    picture: stillOn(offer.chips, removed).some(({ part }) => part === 'picture') ? offer.picture : undefined,
    goes: () => {
      removals.setState({ [key]: undefined });
      offer.point?.sent(heard);
    },
    putBack: () => removals.setState((state) => ({ [key]: { ...removed, ...state[key] } })),
  };
}

/** Everything that waits in the box beside the words, for the message that is sent now: see `takeContext`. */
export function takeDraft(assetKey: string | undefined, contextKey: string | undefined, heard?: Heard) {
  const assets: readonly ChatAsset[] = assetKey === undefined ? [] : readChatAssets(assetKey);
  const { context, picture, goes, putBack } = takeContext(contextKey, heard);
  return {
    assets,
    context,
    picture,
    /** It leaves the box as the message does, so that no other send takes it too. */
    goes() {
      if (assetKey !== undefined) removeChatAssets(assetKey, assets);
      goes();
    },
    putBack() {
      if (assetKey !== undefined) restoreChatAssets(assetKey, assets);
      putBack();
    },
  };
}
