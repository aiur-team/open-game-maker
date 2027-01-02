import { create } from 'zustand';

export type ChatAsset = {
  id: string;
  name: string;
  image?: string;
  categoryPath?: readonly string[];
  note?: string;
  review?: 'want' | 'avoid' | null;
  /** Where its thumb is kept, because an asset can have another one in another game. */
  ratedIn?: string;
};

export const newGameAssetDraftKey = 'new-game';
export const executorAssetDraftKey = 'executor-thread';
export const editorAssetDraftKey = (gameId: string, branchId: string, scopeKey?: string) =>
  JSON.stringify(scopeKey ? ['edit', gameId, branchId, scopeKey] : ['edit', gameId, branchId]);

const empty: readonly ChatAsset[] = [];
const drafts = create<Record<string, readonly ChatAsset[]>>()(() => ({}));

export function useChatAssets(draftKey: string) {
  return drafts((state) => state[draftKey] ?? empty);
}

/* How often something was attached under each key, attaching the same thing again included. */
const stagings = create<Record<string, number>>()(() => ({}));
export function useChatStagings(draftKey: string): number {
  return stagings((state) => state[draftKey] ?? 0);
}

export function readChatAssets(draftKey: string): readonly ChatAsset[] {
  return drafts.getState()[draftKey] ?? empty;
}

export function stageChatAssets(draftKey: string, items: readonly ChatAsset[]): void {
  stagings.setState((state) => ({ [draftKey]: (state[draftKey] ?? 0) + 1 }));
  drafts.setState((state) => {
    const assets = new Map((state[draftKey] ?? empty).map((item) => [item.id, item]));
    for (const item of items) {
      const previous = assets.get(item.id);
      const note = item.note ?? previous?.note;
      const rated = item.review === undefined ? previous : item;
      assets.set(item.id, {
        id: item.id,
        name: item.name,
        image: item.image,
        ...(item.categoryPath ? { categoryPath: item.categoryPath } : {}),
        ...(note ? { note } : {}),
        ...(rated?.review ? { review: rated.review, ratedIn: rated.ratedIn } : {}),
      });
    }
    return { [draftKey]: [...assets.values()] };
  });
}

/**
 * A thumb that waits in a chat follows the one it came from. Another thumb replaces it, and when it is taken back, its
 * asset leaves the chat. An undefined `note` says nothing about the one in the chat.
 */
export function updateChatRatings(ratings: readonly Pick<ChatAsset, 'id' | 'review' | 'note' | 'ratedIn'>[]): void {
  const key = ({ id, ratedIn }: Pick<ChatAsset, 'id' | 'ratedIn'>) => JSON.stringify([ratedIn, id]);
  const latest = new Map(ratings.map((rating) => [key(rating), rating]));
  drafts.setState((state) => {
    const next: Record<string, readonly ChatAsset[]> = {};
    for (const [draftKey, assets] of Object.entries(state)) {
      const left = assets.flatMap((asset) => {
        const rating = asset.review && latest.get(key(asset));
        if (!rating) return [asset];
        if (!rating.review) return [];
        const same = rating.review === asset.review;
        // Only a thumbs-down has a note for everyone, because the game keeps it. Any other is the chat's own.
        let note = same ? asset.note : undefined;
        if (rating.review === 'avoid') note = (rating.note ?? asset.note) || undefined;
        return same && note === asset.note ? [asset] : [{ ...asset, review: rating.review, note }];
      });
      if (left.length) next[draftKey] = left;
    }
    return next;
  }, true);
}

export function removeChatAssets(draftKey: string, items: readonly ChatAsset[]): void {
  if (!items.length) return;
  // An in-flight send owns only its snapshot. Reattaching the same ID creates a new draft entry.
  const submitted = new Set(items);
  drafts.setState((state) => {
    if (!state[draftKey]) return state;
    const remaining = state[draftKey].filter((item) => !submitted.has(item));
    const next = { ...state };
    if (remaining.length) next[draftKey] = remaining;
    else delete next[draftKey];
    return next;
  }, true);
}

/** Puts back what a send took along and could not deliver, unless it was attached again since. */
export function restoreChatAssets(draftKey: string, items: readonly ChatAsset[]): void {
  if (!items.length) return;
  drafts.setState((state) => {
    const now = state[draftKey] ?? empty;
    return { [draftKey]: [...items.filter(({ id }) => !now.some((item) => item.id === id)), ...now] };
  });
}

let owner: string | undefined;
/** What waits belongs to whoever attached it: another account on this page starts with nothing. */
export function claimChatAssets(viewerId: string): void {
  if (owner !== undefined && owner !== viewerId) resetChatAssetDrafts();
  owner = viewerId;
}

export function resetChatAssetDrafts(): void {
  drafts.setState({}, true);
}

/** Message transports can shorten a long body. Keep references before prose unless the body also supplies a title. */
export function withChatAssetIds(
  text: string,
  assets: readonly ChatAsset[],
  { instructionFirst = false } = {},
): string {
  if (!assets.length) return text.trim();
  const catalogue = assets.filter((asset) => !asset.categoryPath);
  const categories = assets.flatMap(({ categoryPath, name, note, review }) =>
    categoryPath ? [{ path: categoryPath, name, note, review }] : [],
  );
  const references = catalogue.length && `Asset IDs: ${JSON.stringify(catalogue.map(({ id }) => id))}`;
  const byNote = new Map<string, string[]>();
  for (const { id, note } of catalogue) {
    if (!note) continue;
    const targets = byNote.get(note);
    if (targets) targets.push(id);
    else byNote.set(note, [id]);
  }
  const notes = [...byNote].map(([note, ids]) => (ids.length === 1 ? { id: ids[0], note } : { ids, note }));
  const reviews = catalogue.flatMap(({ id, review }) => (review ? [{ id, review }] : []));
  const context = [
    references,
    notes.length && `Asset notes: ${JSON.stringify(notes)}`,
    reviews.length && `Asset reviews: ${JSON.stringify(reviews)}`,
    categories.length && `Asset categories: ${JSON.stringify(categories)}`,
  ]
    .filter(Boolean)
    .join('\n');
  return (instructionFirst ? [text.trim(), context] : [context, text.trim()]).filter(Boolean).join('\n\n');
}

export type SentAsset = { id?: string; name?: string; note?: string; review?: 'want' | 'avoid' };

/** A list with something in it. The creator can type anything, so nothing about it is sure. */
function listOf(json: string): unknown[] | undefined {
  try {
    const list: unknown = JSON.parse(json);
    return Array.isArray(list) && list.length ? list : undefined;
  } catch {
    return undefined;
  }
}
const isSentAsset = (value: unknown): value is SentAsset & { ids?: string[] } => {
  if (!value || typeof value !== 'object') return false;
  const { id, ids, name, note, review } = value as Record<string, unknown>;
  const words = [id, name, note].every((word) => word === undefined || typeof word === 'string');
  const many = ids === undefined || (Array.isArray(ids) && ids.every((one) => typeof one === 'string'));
  return words && many && [undefined, 'want', 'avoid'].includes(review as string) && Boolean(id ?? ids ?? name);
};

/** What a paragraph of `withChatAssetIds` names, or nothing when it is the creator's own words. */
function namedAssets(paragraph: string): SentAsset[] | undefined {
  const assets = new Map<string, SentAsset>();
  const categories: SentAsset[] = [];
  const add = (id: string, more: SentAsset) => assets.set(id, { ...assets.get(id), ...more, id });
  for (const line of paragraph.split('\n')) {
    const [, kind, json] = /^Asset (IDs|notes|reviews|categories): (\[.*\])$/u.exec(line) ?? [];
    if (!json) return undefined;
    const list = listOf(json);
    if (!list) return undefined;
    if (kind === 'IDs') {
      if (!list.every((id) => typeof id === 'string')) return undefined;
      list.forEach((id) => add(id, {}));
    } else {
      if (!list.every(isSentAsset)) return undefined;
      if (kind === 'categories') categories.push(...list);
      else
        for (const { ids, id, note, review } of list)
          (ids ?? [id!]).forEach((one) => add(one, { ...(note && { note }), ...(review && { review }) }));
    }
  }
  if (categories.some(({ name }) => !name)) return undefined;
  return [...assets.values(), ...categories.map(({ name, note, review }) => ({ name, note, review }))];
}

/** A sent message's own words, and the assets that `withChatAssetIds` put before or after them. */
export function sentAssets(text: string): { words: string; assets: readonly SentAsset[] } {
  const paragraphs = text.split('\n\n');
  for (const at of [0, paragraphs.length - 1]) {
    const assets = namedAssets(paragraphs[at]!);
    if (assets) return { words: paragraphs.filter((_, index) => index !== at).join('\n\n'), assets };
  }
  return { words: text, assets: [] };
}
