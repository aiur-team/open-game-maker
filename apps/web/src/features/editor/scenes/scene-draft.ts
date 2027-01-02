import type { SceneDoc } from '@ogm/contracts/browser';

/**
 * A drawing that is not saved also stays in the creator's browser. A reload, a closed tab or a phone that drops the page
 * in the background ends the page, and must not end the work.
 */
export type SceneDraft = {
  /** The revision that the steps started from: a save puts only those steps on a newer one. */
  rev: number;
  saved: SceneDoc;
  present: SceneDoc;
};

/** The account that the API named in its last answer. A draft belongs to it, and to one scene of one game. */
let account: string | undefined;
/** The drafts of this page. It never ends one that only another tab has. */
const own = new Set<string>();
const keyOf = (scene: string) => `ogm.scene-draft.${account}/${scene}`;

const tells: (() => void)[] = [];
window.addEventListener('ogm:access-state', (event) => {
  const { userId } = (event as CustomEvent<{ userId: string }>).detail;
  const other = account !== undefined && account !== userId;
  account = userId;
  if (other) for (const tell of tells) tell();
});
/** Tells when another account goes on in the same page. Every listener is told, not only the first. */
export function onOtherAccount(tell: () => void): void {
  tells.push(tell);
}

export function readDraft(scene: string, schemaVersion: number): SceneDraft | undefined {
  try {
    const draft = JSON.parse(localStorage.getItem(keyOf(scene)) ?? 'null') as SceneDraft | null;
    return draft?.saved.schemaVersion === schemaVersion ? draft : undefined;
  } catch {
    return undefined;
  }
}

/** Keeps the draft of a scene, or ends it when everything is saved. */
export function keepDraft(scene: string, draft: SceneDraft | undefined): void {
  const key = keyOf(scene);
  try {
    if (draft && account) {
      own.add(key);
      localStorage.setItem(key, JSON.stringify(draft));
    } else if (own.delete(key)) {
      localStorage.removeItem(key);
    }
  } catch {
    /* A full or blocked storage: the work still lives as long as the page. */
  }
}
