import {
  namedSavePath,
  sceneSavePaths,
  SceneSettingsFile,
  type Branch,
  type MergeConflict,
  type MergePlan,
  type OfferedSave,
} from '@ogm/contracts';
import { schema, type Db } from '@ogm/db';
import { sha256Canonical } from '@ogm/design-log';
import { and, eq } from 'drizzle-orm';

import type { AppDeps } from '../app/types.js';
import { TargetMoved } from '../branches/merge.js';
import { landedOffers, takenOffer } from '../branches/merged-versions.js';
import { savedConflict } from '../branches/offer-merge.js';
import { getBranch } from '../branches/service.js';
import { reasonOf } from '../editor-commits/retry.js';
import { versionCommitter } from '../editor-commits/versions.js';
import { awaitCommit } from '../editor-commits/waiting.js';
import { KINDS, requireRoom } from '../editor-saved/routes.js';
import type { GameRow } from '../games/games.js';
import type { ReleaseRuntime } from '../releases/service.js';
import { parseSceneFiles, type SceneFiles } from '../scenery/source.js';
import { decideScene } from '../scenes/settings.js';
import { creatorAuthor, readSceneHead, seedScene, writeScene } from '../scenes/store.js';
import { ForkError } from './fork-source.js';
import { mergeRefusal } from './taken-commit.js';

type Maker = { userId: string; displayName: string };
type Carries = NonNullable<MergePlan['carries']>;
const LABEL = 'From an offer';
const { editorSaved, uncommittedSaves } = schema;
const itemOf = ({ kind, id }: { kind: string; id: string }) => `${kind}/${id}`;

/** What stands for each scene, preset and fight as it is saved here now. */
function savedStates({ db }: Pick<AppDeps, 'db'>, gameId: string): Map<string, string> {
  const { sceneHeads, sceneSettings } = schema;
  const states = new Map<string, string>();
  const add = (item: string, state: unknown) => states.set(item, sha256Canonical([states.get(item) ?? null, state]));
  for (const { kind, id, ...row } of db.select().from(editorSaved).where(eq(editorSaved.gameId, gameId)).all())
    add(itemOf({ kind, id }), row);
  for (const { scene, rev, doc } of db.select().from(sceneHeads).where(eq(sceneHeads.gameId, gameId)).all())
    add(itemOf({ kind: 'scene', id: scene }), [rev, doc]);
  const settings = db.select().from(sceneSettings).where(eq(sceneSettings.gameId, gameId)).all();
  for (const { scene, name, fields, inPool, deletedAt } of settings)
    add(itemOf({ kind: 'scene', id: scene }), { name, fields, inPool, deletedAt });
  return states;
}

/** Another offer whose files are still on their way to Main in git: this one could clash with it unseen. */
function requireNoneWaits(deps: AppDeps, gameId: string) {
  const landed = landedOffers(deps.sqlite, gameId);
  if (landed.some(({ waits }) => waits)) throw new ForkError('offer_waits_for_main', 409);
  return String(landed.map(({ id }) => id));
}

/** What a version's offer meets in Main now: in git, and in what was saved here and isn't there yet. */
async function meetMain(deps: AppDeps, { commit }: ReleaseRuntime, gameId: string, { sha, offer }: Carries) {
  const waitingItems = () =>
    deps.db.select().from(uncommittedSaves).where(eq(uncommittedSaves.gameId, gameId)).all().map(itemOf);
  /* Read before git is: a save can reach git after it was looked at there, and then it waits no longer. */
  const [offers, states, waiting] = [requireNoneWaits(deps, gameId), savedStates(deps, gameId), waitingItems()];
  const result = await commit.execute({
    ...{ kind: 'land_offer', gameId, sha, check: true },
    ...(offer ? { offer } : {}),
  });
  if (!result.ok) {
    deps.log({ event: 'offer_land_refused', gameId, reason: reasonOf(result) });
    throw mergeRefusal(result);
  }
  const { saved, saves, rebuild } = result.landing!;
  /** Call it with what is saved at that moment. */
  const clashes = () => {
    if (requireNoneWaits(deps, gameId) !== offers) throw new TargetMoved();
    const inGit = new Set(saved.map(itemOf));
    const now = savedStates(deps, gameId);
    const here = new Set([...waiting, ...waitingItems()]);
    const changed = (item: string) => here.has(item) || states.get(item) !== now.get(item);
    const more = saves.filter((save) => changed(itemOf(save)) && !inGit.has(itemOf(save)));
    return [
      ...saved,
      ...more.map(({ kind, id, name, files }) => ({
        ...{ kind, id, name, here: 'changed' as const },
        offered: files.length ? ('changed' as const) : ('deleted' as const),
      })),
    ].map((clash) => (clash.kind === 'asset' ? clash : { ...clash, seen: now.get(itemOf(clash)) ?? '' }));
  };
  return { saves, clashes, rebuild };
}

/**
 * What a version that took an offer brings into Main besides its design, with what its owner has to choose. Undefined for
 * every other merge.
 */
export async function carriedInto(
  deps: AppDeps,
  runtime: ReleaseRuntime,
  { source, target }: { source: Branch; target: Branch },
): Promise<{ carries: Carries; conflicts: MergeConflict[] } | undefined> {
  const { taken } = target.name === 'main' ? takenOffer(deps.sqlite, source.id, 0, source.headRev) : {};
  if (!taken) return undefined;
  /* What was chosen when the offer was taken is in the version's commit, so it isn't asked again. */
  await versionCommitter(deps, { commit: runtime.commit, tell: async () => false })(source.id);
  const version = deps.db.select().from(schema.branches).where(eq(schema.branches.id, source.id)).get()!;
  if (version.gitSha !== null && version.gitRev < version.headRev) throw new ForkError('offer_saves_waiting', 409);
  const carries: Carries = version.gitSha === null ? { sha: taken.sha, offer: true } : { sha: version.gitSha };
  const { clashes } = await meetMain(deps, runtime, source.gameId, carries);
  return { carries, conflicts: clashes().map((clash) => savedConflict(clash, runtime.now())) };
}

async function sceneFrom({ id, files }: OfferedSave): Promise<SceneFiles | { settings: SceneSettingsFile }> {
  const contents = new Map(files.map(({ path, content }) => [path.replace(/^ogm\//u, ''), content]));
  const paths = sceneSavePaths(id);
  const text = async (path: string) => {
    const content = contents.get(path);
    if (content === undefined) throw new Error(`no ${path}`);
    return content;
  };
  const read = {
    head: () => text(paths.head),
    log: () => text(paths.log),
    settings: async () => contents.get(paths.settings),
  };
  const scene = contents.has(paths.head) ? await parseSceneFiles(id, read) : undefined;
  return scene ?? { settings: SceneSettingsFile.parse(JSON.parse(await text(paths.settings))) };
}
type Scene = Awaited<ReturnType<typeof sceneFrom>> | undefined;

function putScene(db: Db, game: GameRow, id: string, scene: Scene, { by, now }: { by: Maker; now: Date }): void {
  if (!scene) {
    decideScene(db, game.id, id, { deleted: true });
    return;
  }
  const { settings } = scene;
  if ('head' in scene) putDocument(db, game, id, scene, { by, now });
  decideScene(db, game.id, id, { ...settings, deleted: false });
}

function putDocument(db: Db, game: GameRow, id: string, scene: SceneFiles, { by, now }: { by: Maker; now: Date }) {
  const { head: offered, log } = scene;
  const head = readSceneHead(db, game.id, id);
  /* The copy's scene says that it is of the copy. */
  const doc = { ...offered.doc, game: head?.doc.game ?? game.slug ?? offered.doc.game };
  if (!head?.rev) {
    seedScene(db, game.id, { head: { ...offered, doc }, log }, now, { replaceUnsaved: true });
    awaitCommit(db, game.id, 'scene', id);
  } else {
    const author = creatorAuthor(by.displayName);
    writeScene(db, game.id, { doc, baseRev: head.rev, author, source: 'editor', label: LABEL, now });
  }
}

function putNamed(db: Db, game: GameRow, { id, files }: OfferedSave, kind: 'preset' | 'fight', by: Maker): void {
  const key = and(eq(editorSaved.gameId, game.id), eq(editorSaved.kind, kind), eq(editorSaved.id, id));
  const found = db.select().from(editorSaved).where(key).get();
  const updatedAt = new Date().toISOString();
  const file = files.find(({ path }) => path.endsWith(namedSavePath(kind, id)));
  if (file) {
    const { label, body, ...more } = KINDS[kind].added.parse(JSON.parse(file.content));
    if (!found || found.deletedAt !== null) requireRoom(db, game.id, kind);
    const list = 'list' in more ? more.list : null;
    const value = { list, label, body: JSON.stringify(body), updatedAt, deletedAt: null };
    db.insert(editorSaved)
      .values({ gameId: game.id, kind, id, createdBy: by.userId, ...value })
      .onConflictDoUpdate({ target: [editorSaved.gameId, editorSaved.kind, editorSaved.id], set: value })
      .run();
  } else if (found?.deletedAt === null)
    db.update(editorSaved).set({ updatedAt, deletedAt: updatedAt }).where(key).run();
  awaitCommit(db, game.id, kind, id);
}

/**
 * The scenes, presets and fights of a taken offer, for the editor of the original: call the result in the transaction
 * that lands its version in Main. Only from then on do its makers see them.
 */
export async function carriedSaves(
  deps: AppDeps,
  runtime: ReleaseRuntime,
  { game, plan, by }: { game: GameRow; plan: MergePlan; by: Maker },
): Promise<((landed: MergePlan) => void) | undefined> {
  if (!plan.carries || getBranch(deps.sqlite, game.id, plan.targetBranchId).name !== 'main') return undefined;
  const { saves, clashes, rebuild } = await meetMain(deps, runtime, game.id, plan.carries);
  const scenes = new Map<string, Scene>();
  for (const save of saves)
    if (save.kind === 'scene') scenes.set(save.id, save.files.length ? await sceneFrom(save) : undefined);
  return ({ conflicts, carries }) => {
    if (rebuild) carries!.rebuild = true;
    if (saves.length) carries!.saves = true;
    const chosen = new Map(
      conflicts.flatMap(({ saved, resolution }) => (saved ? [[itemOf(saved), { resolution, seen: saved.seen }]] : [])),
    );
    /* Somebody changed one here since its owner chose. */
    if (clashes().some((clash) => chosen.get(itemOf(clash))?.seen !== clash.seen || !chosen.has(itemOf(clash))))
      throw new TargetMoved();
    for (const save of saves) {
      if (chosen.get(itemOf(save))?.resolution === 'theirs') continue;
      if (save.kind === 'scene') putScene(deps.db, game, save.id, scenes.get(save.id), { by, now: runtime.now() });
      else putNamed(deps.db, game, save, save.kind, by);
    }
  };
}
