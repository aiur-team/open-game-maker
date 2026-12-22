import { createCipheriv, createDecipheriv, createHash, createHmac, randomUUID } from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import { schema, type Db } from '@ogm/db';
import type { AppDeps } from '../app/types.js';
import { sameSecret } from '../app/internal-auth.js';

type Payload = {
  session: string;
  user: string;
  game: string;
  build: string;
  kind: 'owner' | 'player';
  userEpoch: string;
  gameEpoch: string;
  expires: number;
  release?: string | null;
  snapshot?: string;
};
/* A session grant is a URL credential: an opaque game frame sends no cookie, so the URL alone authorizes each file.
 * Without an expiry a leaked /d/ URL stayed usable for as long as its owner's session kept renewing (#1902). Grants
 * issued in the same window share one expiry, so a reload keeps its URL (and its cached files) for the window, and every
 * grant stays valid for at least one full window, so an open game keeps loading files for SESSION_GRANT_WINDOW_MS. */
export const SESSION_GRANT_WINDOW_MS = 6 * 60 * 60_000;
const sessionGrantExpiry = (now: number) => (Math.floor(now / SESSION_GRANT_WINDOW_MS) + 2) * SESSION_GRANT_WINDOW_MS;
const keyName = (kind: 'user' | 'game', id: string) => `artifact-epoch:${kind}:${id}`;

export function artifactEpoch(db: Db, kind: 'user' | 'game', id: string): string {
  return (
    db
      .select()
      .from(schema.appMeta)
      .where(eq(schema.appMeta.key, keyName(kind, id)))
      .get()?.value ?? ''
  );
}

export function invalidateArtifactGrants(db: Db, kind: 'user' | 'game', id: string): void {
  const key = keyName(kind, id);
  db.insert(schema.appMeta)
    .values({ key, value: randomUUID() })
    .onConflictDoUpdate({ target: schema.appMeta.key, set: { value: randomUUID() } })
    .run();
}

function encryptionKey(deps: AppDeps): Buffer {
  return createHash('sha256').update('artifact-session-grant-v1:').update(deps.config.jobTokenSecret).digest();
}

export function issueSessionGrant(
  deps: AppDeps,
  session: string,
  user: string,
  game: string,
  build: string,
  kind: 'owner' | 'player',
  snapshotId?: string,
): string {
  const release =
    kind === 'player'
      ? deps.db
          .select({ id: schema.games.publishedReleaseId })
          .from(schema.games)
          .where(eq(schema.games.id, game))
          .get()?.id
      : undefined;
  const payload: Payload = {
    session,
    user,
    game,
    build,
    kind,
    userEpoch: artifactEpoch(deps.db, 'user', user),
    gameEpoch: artifactEpoch(deps.db, 'game', game),
    expires: sessionGrantExpiry(Date.now()),
    ...(kind === 'player' ? { release } : {}),
    ...(kind === 'player' && snapshotId ? { snapshot: snapshotId } : {}),
  };
  return seal(deps, payload);
}

// The nonce is keyed by the complete payload, so identical session grants keep
// one URL while a changed session or authorization epoch receives a new one.
function seal(deps: AppDeps, payload: object): string {
  const plaintext = JSON.stringify(payload);
  const nonceKey = createHash('sha256')
    .update('artifact-session-nonce-v1:')
    .update(deps.config.jobTokenSecret)
    .digest();
  const nonce = createHmac('sha256', nonceKey).update(plaintext).digest().subarray(0, 12);
  const cipher = createCipheriv('aes-256-gcm', encryptionKey(deps), nonce);
  const encrypted = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  return Buffer.concat([nonce, cipher.getAuthTag(), encrypted]).toString('base64url');
}

function unseal(deps: AppDeps, token: string): unknown {
  if (!/^[A-Za-z0-9_-]{44,2048}$/u.test(token)) return null;
  const raw = Buffer.from(token, 'base64url');
  if (raw.length < 29) return null;
  const decipher = createDecipheriv('aes-256-gcm', encryptionKey(deps), raw.subarray(0, 12));
  decipher.setAuthTag(raw.subarray(12, 28));
  return JSON.parse(Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()]).toString('utf8')) as unknown;
}

type OperatorPayload = { kind: 'operator'; game: string; build: string; internal: string; expires: number };
const internalDigest = (value: string) =>
  createHash('sha256').update('artifact-operator-grant-v1:').update(value).digest('base64url');

/* A post-publish check held its grant only in the API's memory, so an API restart during the check turned the rest of
 * its game files into `not_allowed` 404s (Blobs, 2026-12-05 23:52Z, #2090). The sealed grant survives a restart, still
 * expires, and stops working when the internal token that minted it is rotated. */
export function issueOperatorGrant(
  deps: AppDeps,
  game: string,
  build: string,
  internalToken: string,
  ttlMs: number,
): string {
  const payload: OperatorPayload = {
    kind: 'operator',
    game,
    build,
    internal: internalDigest(internalToken),
    expires: Date.now() + ttlMs,
  };
  return seal(deps, payload);
}

export function readOperatorGrant(deps: AppDeps, token: string, game: string, build: string): boolean {
  try {
    const payload = unseal(deps, token) as Partial<OperatorPayload> | null;
    return (
      payload?.kind === 'operator' &&
      payload.game === game &&
      payload.build === build &&
      typeof payload.expires === 'number' &&
      payload.expires > Date.now() &&
      typeof payload.internal === 'string' &&
      sameSecret(payload.internal, internalDigest(deps.config.internalToken))
    );
  } catch {
    return false;
  }
}

type MediaPayload = Omit<Payload, 'kind' | 'release' | 'snapshot'> & { kind: 'media'; file: string; cardArt: boolean };
type MediaFile = { game: string; build: string; file: string };

/** One media file per URL, stable for the same session, permissions and issuance window. */
export function mediaGrantIssuer(deps: AppDeps, session: string, user: string, game: string) {
  const userEpoch = artifactEpoch(deps.db, 'user', user);
  const gameEpoch = artifactEpoch(deps.db, 'game', game);
  const expires = sessionGrantExpiry(Date.now());
  return (build: string, file: string, cardArt: boolean): string =>
    seal(deps, {
      kind: 'media',
      session,
      user,
      game,
      build,
      file,
      cardArt,
      userEpoch,
      gameEpoch,
      expires,
    } satisfies MediaPayload);
}

export function readMediaGrant(
  deps: AppDeps,
  token: string,
  { game, build, file }: MediaFile,
): { userId: string; headers: Headers; cardArt: boolean } | null {
  try {
    const payload = unseal(deps, token) as Partial<MediaPayload> | null;
    if (
      payload?.kind !== 'media' ||
      payload.game !== game ||
      payload.build !== build ||
      payload.file !== file ||
      typeof payload.expires !== 'number' ||
      payload.expires <= Date.now() ||
      typeof payload.user !== 'string' ||
      typeof payload.session !== 'string' ||
      payload.userEpoch !== artifactEpoch(deps.db, 'user', payload.user) ||
      payload.gameEpoch !== artifactEpoch(deps.db, 'game', game)
    )
      return null;
    const session = deps.db
      .select()
      .from(schema.session)
      .where(and(eq(schema.session.id, payload.session), eq(schema.session.userId, payload.user)))
      .get();
    if (!session || session.expiresAt.getTime() <= Date.now()) return null;
    return {
      userId: session.userId,
      headers: new Headers({ authorization: `Bearer ${session.token}` }),
      cardArt: payload.cardArt === true,
    };
  } catch {
    return null;
  }
}

export function readSessionGrant(
  deps: AppDeps,
  token: string,
  game: string,
  build: string,
): { userId: string; headers: Headers; kind?: 'player'; snapshotId?: string } | null {
  try {
    const payload = unseal(deps, token) as Payload | null;
    if (
      !payload ||
      payload.game !== game ||
      payload.build !== build ||
      !['owner', 'player'].includes(payload.kind) ||
      typeof payload.expires !== 'number' ||
      payload.expires <= Date.now() ||
      payload.userEpoch !== artifactEpoch(deps.db, 'user', payload.user) ||
      payload.gameEpoch !== artifactEpoch(deps.db, 'game', game)
    )
      return null;
    // A newer release leaves the build check (validOwner) to decide; unpublishing still revokes at once (#2090).
    if (
      payload.kind === 'player' &&
      payload.release &&
      !deps.db.select({ id: schema.games.publishedReleaseId }).from(schema.games).where(eq(schema.games.id, game)).get()
        ?.id
    )
      return null;
    const session = deps.db
      .select()
      .from(schema.session)
      .where(and(eq(schema.session.id, payload.session), eq(schema.session.userId, payload.user)))
      .get();
    if (!session || session.expiresAt.getTime() <= Date.now()) return null;
    return {
      userId: payload.user,
      headers: new Headers({ authorization: `Bearer ${session.token}` }),
      ...(payload.kind === 'player' ? { kind: 'player' as const } : {}),
      ...(payload.kind === 'player' && typeof payload.snapshot === 'string' ? { snapshotId: payload.snapshot } : {}),
    };
  } catch {
    return null;
  }
}
