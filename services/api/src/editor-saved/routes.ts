import { randomUUID } from 'node:crypto';

import { and, count, desc, eq, inArray, isNotNull, isNull, ne } from 'drizzle-orm';
import { Hono, type Context } from 'hono';
import { z } from 'zod';

import { arenaPlacementSchema } from '@ogm/contracts';
import { schema } from '@ogm/db';

import { HttpError } from '../app/errors.js';
import { requirePrincipal } from '../app/principal.js';
import type { ApiBindings } from '../app/types.js';
import { parseBody, parseValue } from '../app/validate.js';
import { awaitCommit } from '../editor-commits/waiting.js';
import { authorizedGame } from '../games/authorize.js';

const { editorSaved } = schema;

/** How many entries of one kind a game keeps, and as many of its deleted ones, the newest. */
const MAX_PER_KIND = 100;

const within = (bytes: number) => (body: unknown) => Buffer.byteLength(JSON.stringify(body)) <= bytes;

const Label = z.string().trim().min(1).max(60);
const List = z.string().min(1).max(100);
/* Loose objects: a later editor's extra keys are stored and given back. */
const Fight = z.array(arenaPlacementSchema).max(500).refine(within(200_000), 'Too big');
const Preset = z.looseObject({ values: z.record(z.string(), z.unknown()) }).refine(within(32 * 1024), 'Too big');
const changes = <Body extends z.ZodType>(body: Body) =>
  z.strictObject({
    label: Label.optional(),
    body: body.optional(),
    deleted: z.boolean().optional(),
    /** The `updatedAt` of the entry this replaces, as the creator knows it. */
    seen: z.string().max(40).optional(),
  });
export const KINDS = {
  fight: { added: z.strictObject({ label: Label, body: Fight }), changed: changes(Fight) },
  preset: { added: z.strictObject({ list: List, label: Label, body: Preset }), changed: changes(Preset) },
};

type Row = typeof editorSaved.$inferSelect;
type Kind = Row['kind'];

function kindParam(c: Context<ApiBindings>): Kind {
  const kind = z.enum(['preset', 'fight']).safeParse(c.req.param('kind'));
  if (!kind.success) throw new HttpError(400, 'invalid_request');
  return kind.data;
}

function entry({ id, list, label, body, createdBy, updatedAt }: Row) {
  return {
    id,
    ...(list === null ? {} : { list }),
    label,
    body: JSON.parse(body) as unknown,
    createdBy,
    updatedAt,
  };
}

const live = (gameId: string, kind: Kind) =>
  and(eq(editorSaved.gameId, gameId), eq(editorSaved.kind, kind), isNull(editorSaved.deletedAt));

/** Call inside the transaction that adds or brings back an entry, so two saves can't both take the last place. */
export function requireRoom(
  db: Pick<ApiBindings['Variables']['deps']['db'], 'select'>,
  gameId: string,
  kind: Kind,
): void {
  const [used] = db.select({ entries: count() }).from(editorSaved).where(live(gameId, kind)).all();
  if (used!.entries >= MAX_PER_KIND) throw new HttpError(409, 'saved_limit_reached');
}

/** Forgets the oldest deleted entries, so that saving and deleting again and again can't fill the database. */
function trimDeleted(db: Pick<ApiBindings['Variables']['deps']['db'], 'select' | 'delete'>, newest: Row): void {
  const ofKind = and(eq(editorSaved.gameId, newest.gameId), eq(editorSaved.kind, newest.kind));
  const old = db
    .select({ id: editorSaved.id })
    .from(editorSaved)
    .where(and(ofKind, isNotNull(editorSaved.deletedAt), ne(editorSaved.id, newest.id)))
    .orderBy(desc(editorSaved.deletedAt))
    .all()
    .slice(MAX_PER_KIND - 1)
    .map(({ id }) => id);
  if (old.length)
    db.delete(editorSaved)
      .where(and(ofKind, inArray(editorSaved.id, old)))
      .run();
}

export const prefix = '/api/v1';

/** What the game's makers saved by name in the editor: arena fights and settings presets (#3717, #4442). */
export default new Hono<ApiBindings>()
  .get('/games/:gameId/editor/saved/:kind', (c) => {
    const game = authorizedGame(c, 'game.edit');
    const kind = kindParam(c);
    const rows = c.get('deps').db.select().from(editorSaved).where(live(game.id, kind)).all();
    c.header('Cache-Control', 'private, no-store');
    return c.json({
      saved: rows.sort((a, b) => a.label.localeCompare(b.label) || a.id.localeCompare(b.id)).map(entry),
    });
  })
  .post('/games/:gameId/editor/saved/:kind', async (c) => {
    const game = authorizedGame(c, 'game.edit');
    const principal = requirePrincipal(c, ['user']);
    const kind = kindParam(c);
    const added: { list?: string; label: string; body: unknown } = await parseBody(c, KINDS[kind].added);
    const row: Row = {
      gameId: game.id,
      kind,
      id: randomUUID(),
      list: added.list ?? null,
      label: added.label,
      body: JSON.stringify(added.body),
      createdBy: principal.userId,
      updatedAt: new Date().toISOString(),
      deletedAt: null,
    };
    c.get('deps').db.transaction(
      (tx) => {
        requireRoom(tx, game.id, kind);
        tx.insert(editorSaved).values(row).run();
        awaitCommit(tx, game.id, kind, row.id);
      },
      { behavior: 'immediate' },
    );
    c.header('Cache-Control', 'private, no-store');
    return c.json(entry(row), 201);
  })
  .patch('/games/:gameId/editor/saved/:kind/:id', async (c) => {
    const game = authorizedGame(c, 'game.edit');
    const kind = kindParam(c);
    const id = parseValue(z.string().min(1).max(64), c.req.param('id'));
    const { label, body, deleted, seen } = await parseBody(c, KINDS[kind].changed);
    const key = and(eq(editorSaved.gameId, game.id), eq(editorSaved.kind, kind), eq(editorSaved.id, id));
    const row = c.get('deps').db.transaction(
      (tx) => {
        const found = tx.select().from(editorSaved).where(key).get();
        /* A deleted entry can only be brought back. */
        if (!found || (found.deletedAt !== null && deleted !== false)) throw new HttpError(404, 'saved_not_found');
        if (body !== undefined && seen !== undefined && seen !== found.updatedAt)
          throw new HttpError(409, 'saved_changed');
        if (found.deletedAt !== null) requireRoom(tx, game.id, kind);
        const now = new Date().toISOString();
        const next: Row = {
          ...found,
          label: label ?? found.label,
          body: body === undefined ? found.body : JSON.stringify(body),
          updatedAt: now,
          deletedAt: deleted ? now : null,
        };
        tx.update(editorSaved).set(next).where(key).run();
        awaitCommit(tx, game.id, kind, id);
        if (deleted) trimDeleted(tx, next);
        return next;
      },
      { behavior: 'immediate' },
    );
    c.header('Cache-Control', 'private, no-store');
    return c.json(entry(row));
  });
