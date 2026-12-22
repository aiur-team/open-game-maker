import type { Patch } from '@ogm/contracts/browser';
import { apply } from '@ogm/design-log/browser';

import { withDeadline } from '../../lib/api/deadline';
import { UNSAVED_EDITS } from '../../lib/unsaved-edits';
import type { DesignSnapshot } from './api';
import type { EditorSessionOptions } from './session';
import type { EditorIntent } from './transactions';
import { samePatches } from './unsent-edits';

type KeptEdit = Pick<EditorIntent, 'label' | 'commands' | 'patches' | 'inverse' | 'inverseCommands' | 'baseValues'>;

/** Edits in line for the server. The first was made on revision `rev` of the design. */
export type KeptEdits = { rev: number; buildId: string; edits: readonly KeptEdit[] };

/** The account that the API named in its last answer. The edits belong to it, and to one branch of a game. */
let account: string | undefined;
window.addEventListener('ogm:access-state', (event) => {
  account = (event as CustomEvent<{ userId: string }>).detail.userId;
});
const prefixOf = (branch: string) => `${UNSAVED_EDITS}${account}/${branch}/`;

/**
 * Keeps the edits of one editing session in the creator's browser, in place of the ones before. A reload, a closed tab
 * or a phone that drops the page in the background ends the page, and must not end the work. False when it cannot.
 */
export function keepEdits(branch: string, lease: number): (kept: KeptEdits) => boolean {
  const key = `${prefixOf(branch)}${lease}`;
  let isWritten = false;
  let isOver = account === undefined;
  return ({ rev, buildId, edits }) => {
    try {
      // They left because another session goes on with them, or because the account signed out.
      isOver ||= isWritten && localStorage.getItem(key) === null;
      if (isOver) return false;
      if (edits.length > 0) localStorage.setItem(key, JSON.stringify({ rev, buildId, edits: edits.map(plain) }));
      else localStorage.removeItem(key);
      isWritten = edits.length > 0;
      return true;
    } catch {
      return false;
    }
  };
}

const plain = ({ label, commands, patches, inverse, inverseCommands, baseValues }: KeptEdit): KeptEdit => ({
  ...{ label, commands, patches, inverse, inverseCommands, baseValues },
});

export type LeftEdits = {
  /** The design they were made again on. */
  snapshot: DesignSnapshot;
  intents: EditorIntent[];
  /** Somebody has changed the same things since, so these stay unsaved. */
  isAnyLost: boolean;
  /** Another session goes on with them. */
  forget(): void;
};

/**
 * The edits that earlier sessions of this account left on this device, on the design as it is now. Their leases ended
 * when this session got its own, so what the server has not saved by now it never will. Nothing when there are none, or
 * when the game has a newer build than this page: they wait for the session with that one.
 */
export async function leftEdits(
  branch: string,
  lease: number,
  pageBuildId: string,
  { getSnapshot, getTransactions }: EditorSessionOptions['api'],
): Promise<LeftEdits | undefined> {
  const sets = readAll(branch).filter((set) => set.lease < lease);
  if (sets.length === 0) return undefined;
  const snapshot = await withDeadline(undefined, (signal) => getSnapshot(signal));
  if (snapshot.buildId !== pageBuildId) return undefined;
  const left: LeftEdits = {
    snapshot,
    intents: [],
    isAnyLost: false,
    forget: () => sets.forEach(({ key }) => drop(key)),
  };
  let { doc } = snapshot;
  for (const { lease: before, kept } of sets) {
    const log = await withDeadline(undefined, (signal) => getTransactions!(kept.rev, signal));
    // The server may have saved the first ones, although their answers never came.
    const open = kept.edits.findIndex((edit, index) => {
      const next = log[index];
      return next?.leaseToken !== before || !samePatches(next.patches, edit.patches);
    });
    if (open === -1) continue;
    const since = log.slice(open).flatMap(({ patches }) => patches);
    for (const edit of kept.edits.slice(open)) {
      const isStale = since.some((patch) => edit.patches.some((own) => overlap(patch, own)));
      try {
        if (isStale || (edit.baseValues && kept.buildId !== pageBuildId)) throw new Error('The design changed');
        const intent = { ...edit, beforeDoc: doc, doc: apply(doc, edit.patches) };
        left.intents.push(intent);
        doc = intent.doc;
      } catch {
        left.isAnyLost = true;
      }
    }
  }
  return left;
}

/** One of the two changes the other's place, or something in it. */
const overlap = ({ path: one }: Patch, { path: other }: Patch) =>
  one.slice(0, other.length).every((part, index) => String(part) === String(other[index]));

/** Every session's, the oldest first. */
function readAll(branch: string): { key: string; lease: number; kept: KeptEdits }[] {
  if (account === undefined) return [];
  const prefix = prefixOf(branch);
  try {
    return Object.keys(localStorage)
      .filter((key) => key.startsWith(prefix) && /^\d+$/u.test(key.slice(prefix.length)))
      .map((key) => ({
        key,
        lease: Number(key.slice(prefix.length)),
        kept: JSON.parse(localStorage.getItem(key)!) as KeptEdits,
      }))
      .sort((one, other) => one.lease - other.lease);
  } catch {
    return [];
  }
}

function drop(key: string): void {
  try {
    localStorage.removeItem(key);
  } catch {
    /* Reading worked a moment ago. */
  }
}
