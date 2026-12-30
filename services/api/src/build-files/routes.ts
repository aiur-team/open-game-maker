import { extname, join } from 'node:path';

import { CONTENT_TYPES, localFrame } from '@ogm/asset-cdn';
import { frameFiles } from '@ogm/games-host/frame-files';
import { buildDir, isComplete } from '@ogm/games-host/layout';
import { Hono } from 'hono';

import type { ApiBindings, AppDeps } from '../app/types.js';
import { findGrantableBuild } from '../artifacts/authorized-grant.js';
import { frameRuntime } from '../builds/publish-failure.js';
import { playTokenOpens, playTokenSecret } from '../play-tokens/token.js';

const ID = /^[A-Za-z0-9_-]{1,128}$/u;
// ponytail: a frame asks for one build's files in a row, so a few are enough. Each holds its rewritten texts in memory.
const KEPT = 4;
type Frame = Awaited<ReturnType<typeof localFrame>>;
const frames = new WeakMap<AppDeps, Map<string, Promise<Frame>>>();

async function readFrame(deps: AppDeps, gameId: string, buildId: string): Promise<Frame> {
  const root = buildDir(deps.config.gamesRoot, gameId, buildId);
  const runtimeSource = await frameRuntime(deps);
  if (!runtimeSource || !(await isComplete(root))) throw new Error('build_not_servable');
  const sharedRoot = join(deps.config.gamesRoot, '_a');
  return localFrame(root, { gameId, buildId, runtimeSource, sharedRoot, frameFiles });
}

/** A finished build never changes, so its list is made once. */
function frameOf(deps: AppDeps, gameId: string, buildId: string): Promise<Frame> {
  const kept = frames.get(deps) ?? new Map<string, Promise<Frame>>();
  frames.set(deps, kept);
  const key = `${gameId}/${buildId}`;
  const frame = kept.get(key) ?? readFrame(deps, gameId, buildId);
  kept.delete(key);
  kept.set(key, frame);
  if (kept.size > KEPT) kept.delete(kept.keys().next().value!);
  frame.catch(() => kept.get(key) === frame && kept.delete(key));
  return frame;
}

/**
 * Studio: the files of a build that the games Worker doesn't hold (#4795), such as one that its maker edits on the
 * public address before it is released. The Worker asks with the play token that it got, and only `play-token` signs
 * one, after the check of who may have this build. Without it nothing here says whether a build exists.
 */
const routes = new Hono<ApiBindings>().get('/:gameId/:buildId/:file', async (c) => {
  const { gameId, buildId, file } = c.req.param();
  const deps = c.get('deps');
  const secret = playTokenSecret(deps);
  const token = c.req.header('x-ogm-play-token') ?? '';
  c.header('Cache-Control', 'no-store');
  if (
    !secret ||
    !ID.test(gameId) ||
    !ID.test(buildId) ||
    !playTokenOpens(secret, { gameId, buildId }, token, Math.floor(Date.now() / 1000)) ||
    !findGrantableBuild(deps, gameId, buildId)
  )
    return c.notFound();
  const frame = await frameOf(deps, gameId, buildId).catch(() => null);
  if (!frame) return c.notFound();
  if (file === 'files.json' && c.req.query('have') === frame.listHash) return c.body(null, 204);
  const bytes = file === 'index.html' ? frame.entry : file === 'files.json' ? frame.list : await frame.read(file);
  if (!bytes) return c.notFound();
  c.header('Content-Type', CONTENT_TYPES[extname(file).slice(1)] ?? 'application/octet-stream');
  // Only the Worker reads this. Opened by itself, a game's page must not run on the API's address.
  c.header('Content-Disposition', 'attachment');
  c.header('Content-Security-Policy', "default-src 'none'; sandbox");
  c.header('X-Content-Type-Options', 'nosniff');
  return c.body(new Uint8Array(bytes));
});

export default routes;
