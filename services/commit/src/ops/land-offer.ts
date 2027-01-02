import { ROOT_GAME_PATH, clashesInGit, isEditorSave, type OfferedSave } from '@ogm/contracts';

import { mainHead } from '../boundary/inputs.js';
import { refused } from '../result.js';
import type { CommitResult } from '../types.js';
import type { OperationContext } from './context.js';
import type { Keep, MergedFiles } from './merge-files.js';
import { mergedCommits } from './merged-commits.js';
import { isSavedBesideDesign } from './metadata-folder.js';
import { nameOf, savedItem } from './offer-contents.js';
import type { ExtractCommitOp } from './operation-types.js';
import { statusOf } from './save-version.js';
import { findCommit } from './stored-commit.js';
import { checkTaken, mergeTaken } from './take-offer.js';

/** Whole scenes, presets and fights, also with those of their files that nobody changed. */
async function savesOf({ entries, offered }: MergedFiles): Promise<OfferedSave[]> {
  const items = new Set(entries.flatMap(({ path }) => (isEditorSave(path) ? [savedItem(path)!] : [])));
  return Promise.all(
    [...items].sort().map(async (item) => {
      const [kind, id] = item.split('/') as [OfferedSave['kind'], string];
      const files = offered.entries.filter(({ path }) => isEditorSave(path) && savedItem(path) === item);
      return {
        ...{ kind, id, name: await nameOf(offered, kind, id) },
        files: await Promise.all(
          files.map(async (entry) => ({ path: entry.path, content: await offered.text(entry) })),
        ),
      };
    }),
  );
}

/** The studio commits the scenes, presets and fights that its owner chose. An asset or code is taken if Main still has what they saw. */
const keptOnMain =
  (take: ExtractCommitOp<'land_offer'>['take'] = []): Keep =>
  (clash) =>
    !clashesInGit(clash) || !take.some(({ id, seen }) => id === clash.id && seen === clash.seen);

const running = new Map<string, Promise<unknown>>();

/**
 * One at a time for each offer. A caller that stopped waiting for its answer asks again, and may undo the merge once it
 * hears of a clash: by then the first one must be over.
 */
export async function landOffer(op: ExtractCommitOp<'land_offer'>, context: OperationContext): Promise<CommitResult> {
  if (op.check) return land(op, context);
  const key = `${op.gameId}/${op.sha}`;
  const before = running.get(key) ?? Promise.resolve();
  const landing = before.catch(() => undefined).then(() => land(op, context));
  running.set(key, landing);
  return landing.finally(() => {
    if (running.get(key) === landing) running.delete(key);
  });
}

async function land(op: ExtractCommitOp<'land_offer'>, context: OperationContext): Promise<CommitResult> {
  const repository = await context.repos.resolve(op.gameId);
  const { request } = await context.app.forOwner(repository.owner);
  if (repository.path !== ROOT_GAME_PATH || !(await findCommit(request, repository, op.sha)))
    return refused('denylist', 'the repository lacks the taken offer');
  const change = { gameId: op.gameId, repository, request };
  for (let attempt = 0; attempt < 3; attempt++) {
    const main = await mainHead(request, repository);
    /* It is there already when only the answer got lost. */
    if ((await mergedCommits(request, repository, main, [op.sha])).length === 0)
      return { ok: true, sha: main, ...(op.check ? { landing: { saved: [], saves: [], rebuild: false } } : {}) };
    const taken = await mergeTaken(
      context,
      change,
      { sha: op.sha, keep: op.check ? () => false : keptOnMain(op.take), ...(op.offer ? { offer: true } : {}) },
      main,
    );
    if (!('merged' in taken)) return taken;
    const verdict = await checkTaken(context, change, { sha: taken.sha, onto: main });
    if (!verdict.allowed) return { ok: false, verdict };
    if (op.check) {
      const { entries, saved } = taken.merged;
      const rebuild = entries.some(({ path }) => !isSavedBesideDesign(path));
      return { ok: true, sha: main, landing: { saved, saves: await savesOf(taken.merged), rebuild } };
    }
    try {
      await request('PATCH /repos/{owner}/{repo}/git/refs/{ref}', {
        ...{ owner: repository.owner, repo: repository.name },
        ...{ ref: 'heads/main', sha: taken.sha, force: false },
      });
      const stayed = taken.merged.saved.filter((clash) => clashesInGit(clash) && keptOnMain(op.take)(clash));
      return {
        ...{ ok: true, sha: taken.sha },
        ...(stayed.length ? { landing: { saved: stayed, saves: [], rebuild: false } } : {}),
      };
    } catch (error) {
      /* Main moved: merge into what is there now. */
      if (statusOf(error) !== 422) throw error;
    }
  }
  return refused('denylist', 'main moved while the offer was merged');
}
