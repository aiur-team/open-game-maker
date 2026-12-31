import type { CommitOp, MergePlan, OfferedSave, SavedClash } from '@ogm/contracts';
import { schema } from '@ogm/db';
import { commitScene } from '@ogm/design-log';
import { and, eq } from 'drizzle-orm';

import { landMergePlan, previewMergePlan } from '../src/branches/merge.js';
import { mergedVersions } from '../src/branches/merged-versions.js';
import { acquireLease } from '../src/design/lease.js';
import { getDesignRuntime } from '../src/design/routes.js';
import { resolveBranch } from '../src/design/store.js';
import { offerLander } from '../src/editor-commits/offers.js';
import { blankScene } from '../src/scenes/store.js';
import { asUser } from './helpers.js';
import { ownRepositories } from './own-repositories.js';
import { ids, now } from './release-fixtures.js';

export const VERSION = 'd'.repeat(40);
const json = (value: unknown) => JSON.stringify(value);
export const extra = (order: number) => {
  const blank = blankScene('spooky-night', 'crypt');
  return { ...blank, layers: { ...blank.layers, extra: { kind: 'objects' as const, order } } };
};

export function crypt(): OfferedSave {
  const saved = commitScene({
    ...{ head: { rev: 0, doc: blankScene('spooky-night', 'crypt') }, log: [], baseRev: 0, doc: extra(3) },
    ...{ author: 'creator', source: 'editor', label: '', now: new Date('2026-10-01T00:00:00Z') },
  });
  if (!saved.ok) throw new Error('fixture');
  return {
    ...{ kind: 'scene', id: 'crypt', name: 'Old crypt' },
    files: [
      { path: 'scenes/crypt.scene.json', content: json(saved.head) },
      { path: 'scenes/crypt.revs.jsonl', content: `${json(saved.revision)}\n` },
      { path: 'scenes/crypt.settings.json', content: json({ name: 'Old crypt', fields: {}, inPool: true }) },
    ],
  };
}
export const fast: OfferedSave = {
  ...{ kind: 'preset', id: 'fast', name: 'Fast' },
  files: [
    {
      path: 'editor/presets/fast.json',
      content: json({ list: 'arena/settings', label: 'Fast', body: { values: { speed: 9 } } }),
    },
  ],
};
export const gone: OfferedSave = { kind: 'fight', id: 'spears', name: 'Spears', files: [] };

/** A version that took an offer with these scenes, presets and fights, and hasn't been merged into Main. */
export async function takenVersion(saves: OfferedSave[], saved: SavedClash[] = [], rebuild = false) {
  const context = await ownRepositories();
  const { app, deps, answers, offer, decide, commit } = context;
  const { source } = getDesignRuntime(deps);
  const saveNamed = (id: string, kind: 'preset' | 'fight', label: string) =>
    deps.db
      .insert(schema.editorSaved)
      .values({ gameId: ids.game, kind, id, label, body: '[]', createdBy: ids.user, updatedAt: now })
      .run();
  saveNamed('spears', 'fight', 'Spears');
  const { id } = (await (await offer()).json()) as { id: string };
  const { plan: taking } = (await (await decide(id, 'take')).json()) as { plan: MergePlan };
  const version = taking.targetBranchId;
  const lease = (branchId: string) => ({
    ...{ actor: ids.user, sessionId: 's' },
    token: acquireLease(deps.sqlite, { gameId: ids.game, branchId, userId: ids.user, sessionId: 's' }).token,
  });
  await previewMergePlan(deps.sqlite, source, ids.game, taking.id);
  await landMergePlan(deps.sqlite, source, ids.game, taking.id, lease(version));

  answers.land_offer = { ok: true, sha: 'b'.repeat(40), landing: { saved, saves, rebuild } };
  const post = async (path: string, body: object = {}) => {
    const response = await app.request(`/api/v1/games/${ids.game}/branches/main/merges${path}`, {
      ...{ method: 'POST', body: json(body) },
      headers: { ...asUser(ids.user), 'content-type': 'application/json' },
    });
    return { status: response.status, body: (await response.json()) as MergePlan & { error?: string } };
  };
  const start = () => post('', { sourceBranchId: version });
  const leased = (planId: string, step: 'land' | 'rollback') => {
    const { sessionId, token } = lease(ids.main);
    return post(`/${planId}/${step}`, { sessionId, token });
  };
  const land = async (planId: string) => {
    await post(`/${planId}/preview`);
    return leased(planId, 'land');
  };
  const undo = (planId: string) => leased(planId, 'rollback');
  const named = (kind: 'preset' | 'fight', savedId: string) =>
    deps.db
      .select()
      .from(schema.editorSaved)
      .where(
        and(
          ...[eq(schema.editorSaved.gameId, ids.game), eq(schema.editorSaved.kind, kind)],
          eq(schema.editorSaved.id, savedId),
        ),
      )
      .get();
  const waiting = () =>
    deps.db
      .select()
      .from(schema.uncommittedSaves)
      .where(eq(schema.uncommittedSaves.gameId, ids.game))
      .all()
      .map(({ kind, id: saveId }) => `${kind}/${saveId}`)
      .sort();
  const merged = () =>
    mergedVersions(deps.sqlite, ids.main, 0, resolveBranch(deps.sqlite, ids.game, 'main').headRev).merged;
  const landings = () =>
    context.operations.filter((op): op is Extract<CommitOp, { kind: 'land_offer' }> => op.kind === 'land_offer');
  const tick = offerLander(deps, { commit: { execute: commit } });
  return { ...context, version, post, start, land, undo, named, waiting, merged, landings, tick };
}
