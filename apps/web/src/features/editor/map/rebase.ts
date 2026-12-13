import type { SceneDoc, SceneTile } from '@ogm/contracts/browser';
import { canonical } from '@ogm/design-log/browser';

import type { History } from './edit';

/** The store manages creator locks separately from the map painter's edits. */
export function canonicalMapTileContent(tile?: SceneTile): string {
  if (!tile) return 'null';
  const content = { ...tile };
  delete content.lockedBy;
  return canonical(content);
}

/** Replay the map painter's changed cells onto the authoritative merged head. */
export function rebaseMapDraft(base: SceneDoc, draft: SceneDoc, head: SceneDoc): SceneDoc {
  if (base === draft) return head;
  if (base === head) return draft;
  const layers = { ...head.layers };
  let changed = false;
  for (const [id, layer] of Object.entries(draft.layers)) {
    if (layer.kind !== 'tiles' || layer.tiles === base.layers[id]?.tiles) continue;
    const before = base.layers[id]?.tiles ?? {};
    const after = layer.tiles ?? {};
    const current = layers[id];
    const tiles = { ...current?.tiles };
    let edited = false;
    for (const cell of new Set([...Object.keys(before), ...Object.keys(after)])) {
      const value = after[cell];
      if (value === before[cell]) continue;
      const encoded = canonicalMapTileContent(value);
      if (encoded === canonicalMapTileContent(before[cell]) || encoded === canonicalMapTileContent(tiles[cell]))
        continue;
      if (value === undefined) delete tiles[cell];
      else tiles[cell] = value;
      edited = true;
    }
    if (!edited) continue;
    layers[id] = { ...(current?.kind === 'tiles' ? current : layer), tiles };
    changed = true;
  }
  return changed ? { ...head, layers } : head;
}

export function rebaseMapHistory(history: History, sent: SceneDoc, head: SceneDoc): History {
  const replay = (draft: SceneDoc) => rebaseMapDraft(sent, draft, head);
  return { past: history.past.map(replay), present: replay(history.present), future: history.future.map(replay) };
}
