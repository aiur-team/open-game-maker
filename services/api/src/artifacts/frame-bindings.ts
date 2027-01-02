import { timingSafeEqual } from 'node:crypto';
import type { Context } from 'hono';
import { PlaySnapshotIdSchema } from '@ogm/contracts';
import type { ApiBindings, AppDeps } from '../app/types.js';
import { artifactEpoch } from './session-grants.js';
import { authorizedGrant } from './authorized-grant.js';
import { authorizedPreview } from './authorized-preview.js';
import { authorizedLive } from './authorized-live.js';
import { allowedArtifactRequest } from './app-origin.js';
import { currentArtifactSession } from './current-session.js';
import { sign as digest } from './asset-token.js';
import { playTokenOpens, heldPlayToken, playTokenSecret } from '../play-tokens/token.js';

type Kind = 'build' | 'preview' | 'live';
type Binding = {
  id: string;
  user: string;
  session: string;
  game: string;
  build: string;
  ticket: string;
  snapshotId?: string;
  kind: Kind;
  userEpoch: string;
  gameEpoch: string;
  issued: number;
  expires: number;
};
const TTL_MS = 12 * 60 * 60 * 1000;
const RENEW_GRACE_MS = 7 * 24 * 60 * 60 * 1000;
const idPattern = /^[0-9a-f]{32}$/u;

async function bindingBody(request: Request): Promise<unknown> {
  if (!request.body) return null;
  const reader = request.body.getReader();
  let size = 0;
  const chunks: Uint8Array[] = [];
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => reject(new Error('binding body timeout')), 5_000);
  });
  try {
    while (true) {
      const item = await Promise.race([reader.read(), timeout]);
      if (item.done) break;
      size += item.value.byteLength;
      if (size > 4096) throw new Error('binding body too large');
      chunks.push(item.value);
    }
    const bytes = new Uint8Array(size);
    let offset = 0;
    for (const chunk of chunks) {
      bytes.set(chunk, offset);
      offset += chunk.byteLength;
    }
    return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)) as unknown;
  } catch {
    void reader.cancel().catch(() => undefined);
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Whether the frame proves with its play token that it already plays this build from the CDN (#3830): one signed here
 * for this player, game and build that has not ended. Like a frame registered before, it may outlive its release.
 */
function playsFromCdn(deps: AppDeps, player: { gameId: string; buildId: string; userId: string }, held: string) {
  const secret = playTokenSecret(deps);
  const now = Math.floor(Date.now() / 1000);
  return secret !== undefined && heldPlayToken(secret, player, held) && playTokenOpens(secret, player, held, now);
}

/** Seal the scope and epoch for one frame; the proof also requires the original app session. */
export async function createFrameBinding(c: Context<ApiBindings>): Promise<Response> {
  const deps = c.get('deps');
  const principal = c.get('principal');
  const session = c.get('sessionId');
  const secret = deps.config.artifactProofSecret;
  if (
    principal.kind !== 'user' ||
    !session ||
    !secret ||
    !allowedArtifactRequest(c) ||
    c.req.header('x-ogm-artifact-request') !== '1' ||
    Number(c.req.header('content-length') ?? 0) > 4096
  )
    return c.notFound();
  const body = await bindingBody(c.req.raw);
  if (!body || typeof body !== 'object' || Array.isArray(body)) return c.notFound();
  const { id, kind, game, build, ticket, snapshotId, held } = body as Record<string, unknown>;
  const snapshot = PlaySnapshotIdSchema.optional().safeParse(snapshotId);
  if (
    Object.keys(body).some((key) => !['id', 'kind', 'game', 'build', 'ticket', 'snapshotId', 'held'].includes(key)) ||
    typeof id !== 'string' ||
    !idPattern.test(id) ||
    typeof kind !== 'string' ||
    !['build', 'preview', 'live'].includes(kind) ||
    typeof game !== 'string' ||
    typeof build !== 'string' ||
    (ticket !== undefined && typeof ticket !== 'string') ||
    !snapshot.success ||
    (snapshot.data !== undefined && kind !== 'build') ||
    (held !== undefined && (typeof held !== 'string' || held.length > 1100 || kind !== 'build')) ||
    (kind !== 'build' && !ticket) ||
    (kind === 'build' && ticket !== undefined)
  )
    return c.notFound();
  const userEpoch = artifactEpoch(deps.db, 'user', principal.userId);
  const gameEpoch = artifactEpoch(deps.db, 'game', game);
  const allowed =
    kind === 'build'
      ? await authorizedGrant(deps, principal, game, build, c.req.raw.headers, {
          snapshotId: snapshot.data,
          existingFrame:
            held !== undefined && playsFromCdn(deps, { gameId: game, buildId: build, userId: principal.userId }, held),
        })
      : kind === 'preview'
        ? await authorizedPreview(deps, principal, game, ticket as string, build)
        : await authorizedLive(deps, principal, game, ticket as string, build);
  if (
    !allowed ||
    !currentArtifactSession(c) ||
    userEpoch !== artifactEpoch(deps.db, 'user', principal.userId) ||
    gameEpoch !== artifactEpoch(deps.db, 'game', game)
  )
    return c.notFound();
  const now = Date.now();
  const payload: Binding = {
    id,
    user: principal.userId,
    session: digest(secret, 'frame-session-v1', session),
    game,
    build,
    ticket: (ticket as string | undefined) ?? '',
    ...(snapshot.data !== undefined ? { snapshotId: snapshot.data } : {}),
    kind: kind as Kind,
    userEpoch,
    gameEpoch,
    issued: now,
    expires: now + TTL_MS,
  };
  return bindingResponse(c, payload, secret);
}

function bindingResponse(c: Context<ApiBindings>, payload: Binding, secret: string): Response {
  const encoded = Buffer.from(JSON.stringify(payload)).toString('base64url');
  return c.json(
    { binding: `${encoded}.${digest(secret, 'frame-binding-v1', encoded)}`, renewInMs: TTL_MS - 60_000 },
    200,
    {
      'Cache-Control': 'no-store',
      'Cross-Origin-Resource-Policy': 'same-origin',
    },
  );
}

function readFrameBinding(c: Context<ApiBindings>, grace = 0): Binding | null {
  const token = c.req.header('x-ogm-frame-binding') ?? '';
  const secret = c.get('deps').config.artifactProofSecret;
  const principal = c.get('principal');
  const session = c.get('sessionId');
  const match = /^([A-Za-z0-9_-]{1,3072})\.([A-Za-z0-9_-]{43})$/u.exec(token);
  if (!match || !secret || !session || principal.kind !== 'user') return null;
  const expected = Buffer.from(digest(secret, 'frame-binding-v1', match[1]!));
  const actual = Buffer.from(match[2]!);
  if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) return null;
  let entry: Binding;
  try {
    entry = JSON.parse(Buffer.from(match[1]!, 'base64url').toString('utf8')) as Binding;
  } catch {
    return null;
  }
  const deps = c.get('deps');
  const valid = !!(
    entry &&
    typeof entry.issued === 'number' &&
    typeof entry.expires === 'number' &&
    entry.issued <= Date.now() + 30_000 &&
    entry.expires + grace > Date.now() &&
    entry.expires === entry.issued + TTL_MS &&
    entry.user === principal.userId &&
    entry.session === digest(secret, 'frame-session-v1', session) &&
    ['build', 'preview', 'live'].includes(entry.kind) &&
    typeof entry.game === 'string' &&
    typeof entry.build === 'string' &&
    typeof entry.ticket === 'string' &&
    (entry.snapshotId === undefined || (entry.kind === 'build' && typeof entry.snapshotId === 'string')) &&
    entry.userEpoch === artifactEpoch(deps.db, 'user', entry.user) &&
    entry.gameEpoch === artifactEpoch(deps.db, 'game', entry.game)
  );
  return valid ? entry : null;
}

/** Verify the signed frame scope against the live app session and revocation epochs. */
export function matchingFrameBinding(
  c: Context<ApiBindings>,
  kind: Kind,
  game: string,
  build: string,
  ticket: string,
): Binding | null {
  const entry = readFrameBinding(c);
  return entry && entry.kind === kind && entry.game === game && entry.build === build && entry.ticket === ticket
    ? entry
    : null;
}

/** Renew only an unchanged frame, never a grant invalidated by a session or epoch change. */
export async function renewFrameBinding(c: Context<ApiBindings>): Promise<Response> {
  const deps = c.get('deps');
  const principal = c.get('principal');
  const secret = deps.config.artifactProofSecret;
  if (
    principal.kind !== 'user' ||
    !secret ||
    !allowedArtifactRequest(c) ||
    c.req.header('x-ogm-artifact-request') !== '1'
  )
    return c.notFound();
  const entry = readFrameBinding(c, RENEW_GRACE_MS);
  if (!entry) return c.notFound();
  const allowed =
    entry.kind === 'build'
      ? await authorizedGrant(deps, principal, entry.game, entry.build, c.req.raw.headers, {
          existingFrame: true,
          snapshotId: entry.snapshotId,
        })
      : entry.kind === 'preview'
        ? await authorizedPreview(deps, principal, entry.game, entry.ticket, entry.build)
        : await authorizedLive(deps, principal, entry.game, entry.ticket, entry.build);
  if (!allowed || !currentArtifactSession(c) || !readFrameBinding(c, RENEW_GRACE_MS)) return c.notFound();
  const issued = Date.now();
  return bindingResponse(c, { ...entry, issued, expires: issued + TTL_MS }, secret);
}
