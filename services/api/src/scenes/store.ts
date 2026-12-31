import { and, asc, eq, gt } from 'drizzle-orm';

import {
  SCENE_MODEL_PACK_ADAPTER,
  SceneDocSchema,
  SceneRevisionSchema,
  type SceneAuthor,
  type SceneDoc,
  type SceneHead,
  type SceneRevision,
  type SceneSource,
} from '@ogm/contracts';
import { schema, type Db } from '@ogm/db';
import { commitScene, isAgent, sha256Canonical, type CommitSceneResult } from '@ogm/design-log';

import { awaitCommit } from '../editor-commits/waiting.js';
import { sceneSummary, type SceneFiles, type SceneSummary } from '../scenery/source.js';
import { inheritSettings, startAsDraft } from './settings.js';

/**
 * The shared scene store (#1209): #1207's head and revision log in the API's database, so the creator's map maker and
 * every agent's `gm scene pull`/`push` meet on one history. The rules are `commitScene`'s; this only persists them.
 */
export type SceneStore = { head: SceneHead; log: SceneRevision[] };
/** The database or a transaction on it. */
type Conn = Pick<Db, 'select' | 'insert'>;

/** A new, empty model scene. */
export function blankScene(game: string, scene: string): SceneDoc {
  return {
    schemaVersion: 1,
    game,
    scene,
    packAdapter: SCENE_MODEL_PACK_ADAPTER,
    bounds: { width: 16, height: 16 },
    layers: { objects: { kind: 'objects', order: 0 } },
    objects: {},
    hd2d: {},
  };
}

export function readSceneHead(db: Conn, gameId: string, scene: string): SceneHead | undefined {
  const head = db
    .select()
    .from(schema.sceneHeads)
    .where(and(eq(schema.sceneHeads.gameId, gameId), eq(schema.sceneHeads.scene, scene)))
    .get();
  if (!head) return undefined;
  return { rev: head.rev, doc: SceneDocSchema.parse(JSON.parse(head.doc)) };
}

export function readScene(db: Conn, gameId: string, scene: string): SceneStore | undefined {
  const head = readSceneHead(db, gameId, scene);
  if (!head) return undefined;
  const log = db
    .select({ revision: schema.sceneRevisions.revision })
    .from(schema.sceneRevisions)
    .where(and(eq(schema.sceneRevisions.gameId, gameId), eq(schema.sceneRevisions.scene, scene)))
    .orderBy(asc(schema.sceneRevisions.rev))
    .all()
    .map((row) => SceneRevisionSchema.parse(JSON.parse(row.revision)));
  return { head, log };
}

export function listScenes(db: Db, gameId: string): SceneSummary[] {
  const heads = db
    .select({ scene: schema.sceneHeads.scene })
    .from(schema.sceneHeads)
    .where(eq(schema.sceneHeads.gameId, gameId))
    .orderBy(asc(schema.sceneHeads.scene))
    .all();
  return heads.flatMap(({ scene }) => {
    const log = readScene(db, gameId, scene)?.log ?? [];
    return log.length > 0 ? [sceneSummary(scene, log)] : [];
  });
}

/** Every scene id the game has used, deleted scenes included. */
export function sceneIds(db: Db, gameId: string): Set<string> {
  const heads = db
    .select({ scene: schema.sceneHeads.scene })
    .from(schema.sceneHeads)
    .where(eq(schema.sceneHeads.gameId, gameId))
    .all();
  return new Set(heads.map(({ scene }) => scene));
}

/** List only saved scene heads and their current revisions. */
export function listSceneHeads(db: Db, gameId: string): { scene: string; rev: number; hash: string }[] {
  return db
    .select({ scene: schema.sceneHeads.scene, rev: schema.sceneHeads.rev, doc: schema.sceneHeads.doc })
    .from(schema.sceneHeads)
    .where(and(eq(schema.sceneHeads.gameId, gameId), gt(schema.sceneHeads.rev, 0)))
    .orderBy(asc(schema.sceneHeads.scene))
    .all()
    .map(({ scene, rev, doc }) => ({ scene, rev, hash: sha256Canonical(SceneDocSchema.parse(JSON.parse(doc))) }));
}

/**
 * Why a head and log may not start a game's shared scene, or undefined when they may: it must be this game's scene, and
 * its log revisions 1..rev in order. `agentOnly` is for history an agent sends: only the API records a creator's
 * revision, so a sent log naming one is refused rather than trusted to lock units against every other agent.
 */
export function seedRefusal(
  store: SceneStore,
  ids: { game: string; scene: string },
  options: { agentOnly?: boolean } = {},
): string | undefined {
  if (store.head.doc.game !== ids.game || store.head.doc.scene !== ids.scene) return 'it is another game or scene';
  if (store.log.length !== store.head.rev || store.log.some((revision, index) => revision.rev !== index + 1)) {
    return `its log is not revisions 1..${store.head.rev} in order`;
  }
  if (options.agentOnly && store.log.some((revision) => !isAgent(revision.author))) {
    return "it holds a creator's revision";
  }
  return undefined;
}

/**
 * Seed the shared store with committed history so agents' bases still resolve. A repository seed may replace a
 * revision-zero placeholder. A saved shared head always wins.
 */
export function seedScene(
  db: Db,
  gameId: string,
  { settings, ...files }: SceneFiles,
  now: Date,
  options: { replaceUnsaved?: boolean } = {},
): SceneStore {
  return db.transaction((tx) => {
    const scene = files.head.doc.scene;
    const existing = readScene(tx, gameId, scene);
    if (existing) {
      if (!options.replaceUnsaved || existing.head.rev > 0 || files.head.rev === 0) return existing;
      tx.delete(schema.sceneHeads)
        .where(and(eq(schema.sceneHeads.gameId, gameId), eq(schema.sceneHeads.scene, scene)))
        .run();
    }
    insertStore(tx, gameId, files, now);
    if (settings) inheritSettings(tx, gameId, scene, settings);
    if (!options.replaceUnsaved && files.head.rev > 0) startAsDraft(tx, gameId, scene);
    return files;
  });
}

function insertStore(db: Conn, gameId: string, store: SceneStore, now: Date): void {
  const scene = store.head.doc.scene;
  for (const revision of store.log) {
    db.insert(schema.sceneRevisions)
      .values({ gameId, scene, rev: revision.rev, revision: JSON.stringify(revision) })
      .run();
  }
  db.insert(schema.sceneHeads)
    .values({ gameId, scene, rev: store.head.rev, doc: JSON.stringify(store.head.doc), updatedAt: now.toISOString() })
    .run();
}

export type SceneWrite = {
  doc: SceneDoc;
  baseRev: number;
  author: SceneAuthor;
  source: SceneSource;
  label: string;
  now: Date;
  createOnly?: boolean;
  /** As in `commitScene`. */
  replaces?: number;
};

export class SceneAlreadyExistsError extends Error {}

/**
 * Commit one writer's document on the current head. A scene nobody has saved yet starts empty at revision 0, as
 * `gm scene pull --pack` starts one. `commitScene` may throw `InvalidSceneError` or `SceneBaseUnavailableError`.
 */
export function writeScene(db: Db, gameId: string, write: SceneWrite): CommitSceneResult {
  return db.transaction((tx) => {
    const store = readScene(tx, gameId, write.doc.scene);
    if (write.createOnly && store) throw new SceneAlreadyExistsError();
    const head: SceneHead = store?.head ?? {
      rev: 0,
      doc: { ...write.doc, layers: {}, objects: {}, hd2d: {} },
    };
    const result = commitScene({ head, log: store?.log ?? [], ...write });
    if (!result.ok || !result.revision) return result;
    tx.insert(schema.sceneRevisions)
      .values({
        gameId,
        scene: write.doc.scene,
        rev: result.revision.rev,
        revision: JSON.stringify(result.revision),
      })
      .run();
    const doc = JSON.stringify(result.head.doc);
    const updatedAt = write.now.toISOString();
    tx.insert(schema.sceneHeads)
      .values({ gameId, scene: write.doc.scene, rev: result.head.rev, doc, updatedAt })
      .onConflictDoUpdate({
        target: [schema.sceneHeads.gameId, schema.sceneHeads.scene],
        set: { rev: result.head.rev, doc, updatedAt },
      })
      .run();
    /* A game may build from its scenes on `main`, and an agent's work gets there with its pull request. */
    if (!isAgent(write.author)) awaitCommit(tx, gameId, 'scene', write.doc.scene);
    else if (!store?.log.length) startAsDraft(tx, gameId, write.doc.scene);
    return result;
  });
}

/**
 * The history as a game's repository holds it: any copy or a later public repository shows that, so it says that a creator
 * made a revision and never who. Agents get it this way too, because they commit what they pull.
 */
export function nameless(store: SceneStore): SceneStore {
  return { ...store, log: store.log.map((entry) => (isAgent(entry.author) ? entry : { ...entry, author: 'creator' })) };
}

/** A creator's display name as a scene author slug (`Kevin` → `kevin`); `creator` when it has no usable letters. */
export function creatorAuthor(displayName: string): SceneAuthor {
  const slug = displayName
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^[^a-z]+|-+$/g, '')
    .slice(0, 32)
    .replace(/-+$/, '');
  return slug.length > 0 ? slug : 'creator';
}
