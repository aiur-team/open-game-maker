import type { ChangeNote } from '@ogm/contracts';

import type { AppDeps } from '../app/types.js';
import type { Changelog } from './preview.js';

/** What the app commits by itself: `lock-slot-assets.ts` and `update-asset-allowlist.ts` of the commit service. */
const APP_COMMIT = /^assets: (?:lock (?:\S+|\d+ assets) for|update) \S+$/u;
const TAKEN_BACK = /^(?:Undo|Reverted) /u;
/** An id and nothing else, also behind what was done with it: `scene.music`, `Placed goblin1`. */
const INTERNAL = /^(?:[A-Z][a-z]+ )?(?=[a-z])(?=\S*(?:[\d._:/@-]|[a-z][A-Z]))\S+(?: and \d+ more)?$/u;

const isAppCommit = ({ source, txId, text }: ChangeNote) =>
  !txId && (!source || source.startsWith('commit:')) && APP_COMMIT.test(text);

/** The labels of the edits from the first noted one up to the released design, in order. */
function savedLabels(deps: AppDeps, snapshotId: string, txIds: string[]) {
  return deps.sqlite
    .prepare<[string, string], { id: string; label: string }>(
      `SELECT tx.id, tx.label FROM override_snapshots s JOIN design_transactions tx ON tx.branch_id = s.branch_id
       WHERE s.id = ? AND tx.kind = 'manual' AND tx.rev <= s.head_rev AND tx.rev >=
         (SELECT MIN(rev) FROM design_transactions WHERE branch_id = s.branch_id AND id IN (SELECT value FROM json_each(?)))
       ORDER BY tx.rev`,
    )
    .all(snapshotId, JSON.stringify(txIds));
}

/** Whether an edit still counts at the end: one that was undone may have been made again. */
function isStanding(labels: string[], text: string): boolean {
  let count = 0;
  for (const label of labels) {
    if (label === text) count += 1;
    else if (label === `Undo ${text}`) count = Math.max(0, count - 1);
  }
  return count > 0;
}

/**
 * A stored release's notes without the lines that are not for players. Before #3859 each edit was noted with the label it
 * was saved with, also when it was undone, and so were the app's own commits. Today's notes never have the saved label
 * of an undo or an internal name, so they stay as they are. The stored row keeps every line.
 */
export function playerNotes(deps: AppDeps, snapshotId: string, { summary, items }: Changelog): Changelog {
  const hidden = new Set(items.filter(isAppCommit));
  const isSuspect = ({ txId, text }: ChangeNote) => txId && (TAKEN_BACK.test(text) || INTERNAL.test(text));
  if (items.some(isSuspect)) {
    const saved = savedLabels(
      deps,
      snapshotId,
      items.flatMap(({ txId }) => txId ?? []),
    );
    const labels = new Map(saved.map(({ id, label }) => [id, label.trim()]));
    const order = [...labels.values()];
    const old = items.filter(({ txId, text }) => txId && (labels.get(txId) ?? text) === text);
    const texts = new Set(old.map(({ text }) => text));
    for (const item of old)
      if (isSuspect(item) || (texts.has(`Undo ${item.text}`) && !isStanding(order, item.text))) hidden.add(item);
  }
  if (!hidden.size) return { summary, items };
  const kept = items.filter((item) => !hidden.has(item));
  const isGone = [...hidden].some(({ text }) => text === summary) && !kept.some(({ text }) => text === summary);
  return { summary: isGone ? (kept[0]?.text ?? 'Updates') : summary, items: kept };
}
