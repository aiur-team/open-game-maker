import { SceneIdSchema, TargetAssetId, type JobPlan } from '@ogm/contracts';

import type { EditorView } from './creator-edit.js';

/** The ids in the line that the message box puts before the words when something is attached. A quote may come first. */
function attachedIds(message: string): string[] {
  const [, list] = /^Asset IDs: (\[.*\])$/mu.exec(message) ?? [];
  try {
    const ids: unknown = list && JSON.parse(list);
    return Array.isArray(ids) ? ids.flatMap((id) => TargetAssetId.safeParse(id).data ?? []).slice(0, 50) : [];
  } catch {
    // Someone wrote such a line themselves.
    return [];
  }
}

/** What a change request is about, by id, for the task it starts. Never its words. */
export function targets(
  message: string,
  view: EditorView | undefined,
): Pick<JobPlan, 'targetAssets' | 'targetScene' | 'targetPanel'> {
  const assets = attachedIds(message);
  return {
    ...(assets.length ? { targetAssets: assets } : {}),
    targetScene: SceneIdSchema.safeParse(view?.scene).data,
    targetPanel: view?.panel,
  };
}
