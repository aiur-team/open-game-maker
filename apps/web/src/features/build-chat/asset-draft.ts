import { create } from 'zustand';

export type ChatAsset = {
  id: string;
  name: string;
  image?: string;
  categoryPath?: readonly string[];
  note?: string;
  review?: 'want' | 'avoid' | null;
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

export function readChatAssets(draftKey: string): readonly ChatAsset[] {
  return drafts.getState()[draftKey] ?? empty;
}

export function stageChatAssets(draftKey: string, items: readonly ChatAsset[]): void {
  drafts.setState((state) => {
    const assets = new Map((state[draftKey] ?? empty).map((item) => [item.id, item]));
    for (const item of items) {
      const previous = assets.get(item.id);
      const note = item.note ?? previous?.note;
      const review = item.review === undefined ? previous?.review : item.review;
      assets.set(item.id, {
        id: item.id,
        name: item.name,
        image: item.image,
        ...(item.categoryPath ? { categoryPath: item.categoryPath } : {}),
        ...(note ? { note } : {}),
        ...(review ? { review } : {}),
      });
    }
    return { [draftKey]: [...assets.values()] };
  });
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
