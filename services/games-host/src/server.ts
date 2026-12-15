import { createReadStream, type Stats } from 'node:fs';
import { lstat, readFile, readdir, stat } from 'node:fs/promises';
import { join, posix } from 'node:path';
import { Readable } from 'node:stream';
import { constants as zlib, createBrotliCompress, createGzip } from 'node:zlib';

import { Hono, type Context, type Handler, type MiddlewareHandler } from 'hono';
import { cachePlanSchema, crossOriginIsolationHeaders, WASM_THREADS_PARAM } from '@ogm/contracts';

import { gameHeaders, healthHeaders } from './headers.js';
import { FRAME_OBSERVER, FRAME_OBSERVER_FILE, observeFrameHtml } from './frame-observer.js';
import { BadBlobName, BadId, blobPath, buildDir, isComplete, isServableId, lookupBuildFile } from './layout.js';
import { isCompressiblePath, mimeForPath } from './mime.js';
import { liveAsset, liveEntry } from './live-route.js';
import { bootstrapPreviewHtml, PREVIEW_BOOTSTRAP, PREVIEW_BOOTSTRAP_FILE } from './preview-bootstrap.js';
import { artifactBlobIndex } from './blob-index.js';
import { isVerifiedAsset } from './verified-asset.js';
import { AUDIO_DIAG_HTML, AUDIO_DIAG_JS } from './audio-diag.js';
import type { AuthorizationRequest } from './authorization-check.js';
import { mountCardMedia } from './card-media.js';
import { AUDIO_OUTPUT, AUDIO_OUTPUT_FILE } from './audio-output.js';
import { ENTRY_AUDIO, ENTRY_AUDIO_FILE } from './entry-audio.js';
import { rewriteRootReferences } from './root-references.js';
import { scanLegacyText, transformedIntegrity } from './text-scan.js';
import { authorizationResource, type AuthorizationDiagnostic } from './auth-diagnostics.js';
import { createArtifactProofVerifier } from './artifact-proof.js';
import { frameBootstrap } from './frame-bootstrap.js';

export interface GamesHostOptions {
  appOrigin: string;
  root: string;
  uptimeSec?: () => number;
  version: string;
  workerScript: string;
  /** Trusted frame runtime compiled from @gm/host; absent means the new bootstrap stays unavailable. */
  frameRuntimeSource?: string;
  /** Gate enabled for deployments that still use the release registry for legacy public routes. */
  releaseGate?: boolean;
  requireGameGrants?: boolean;
  /** Keep authorization-scoped draft, preview and live paths during the app-shell rollout. */
  allowLegacyFrameAssets?: boolean;
  authorize?: (request: AuthorizationRequest) => Promise<boolean | { allowed: boolean; cacheable?: boolean }>;
  onAuthorizationFailure?: (diagnostic: AuthorizationDiagnostic) => void;
  /** How long an allowed check is reused for the same request (default 10 s). Denials and failures are never reused. */
  authorizationReuseMs?: number;
  resolvePreview?: (gameId: string, accessId: string) => Promise<string | null>;
  /** Off only to switch the iPhone audio hand-off off without a deploy (audio-output.ts; OGM_GAMES_AUDIO_OUTPUT=false). */
  audioOutput?: boolean;
  /** This host's public origin. A sandboxed frame's policy names it beside 'self' (see secureResponse). */
  gamesOrigin?: string;
  artifactProofSecret?: string;
}

export function createApp(options: GamesHostOptions): Hono {
  const app = new Hono();
  const gameHeaderEntries = Object.entries(gameHeaders(options.appOrigin));
  const uptimeSec = options.uptimeSec ?? (() => process.uptime());
  const reported = new WeakSet<Request>();
  const fileChecks = new WeakSet<Request>();
  const cacheableFiles = new WeakSet<Request>();
  const immutableFiles = new WeakSet<Request>();
  const verifyArtifactProof = createArtifactProofVerifier(options.artifactProofSecret ?? '');
  const reportFailure = (context: Context, diagnostic: AuthorizationDiagnostic) => {
    reported.add(context.req.raw);
    options.onAuthorizationFailure?.(diagnostic);
  };
  /* A game boot fetches hundreds of files through one draft grant at once; each used to make its own API call, and on a
   * loaded host most timed out and 404ed (Blobs: 264 of 329 blobs, 2026-11-29). Identical checks in flight share one call.
   * Sharing only in-flight calls still cost one API round trip per wave of files: at load ~70 each took ~4.5 s and some hit
   * the 8 s timeout, so Blobs took over a minute to load and a 503 file could stall its boot (2026-12-03). An allowed
   * result is therefore reused for a few seconds; a denial or failure is never reused, so revocation lags by at most that. */
  const reuseMs = options.authorizationReuseMs ?? 10_000;
  type Authorization = { allowed: boolean; cacheable?: boolean };
  const inFlight = new Map<string, Promise<Authorization>>();
  const allowedUntil = new Map<string, { until: number; result: Authorization }>();
  const authorize = options.authorize
    ? (request: Parameters<NonNullable<GamesHostOptions['authorize']>>[0], fresh = false): Promise<Authorization> => {
        const key = JSON.stringify(request);
        const until = allowedUntil.get(key);
        if (until !== undefined && !fresh) {
          if (until.until > Date.now()) return Promise.resolve(until.result);
          allowedUntil.delete(key);
        }
        const existing = inFlight.get(key);
        if (existing) return existing;
        const check = options.authorize!(request)
          .then((response) => {
            const result = typeof response === 'boolean' ? { allowed: response } : response;
            if (result.allowed && reuseMs > 0 && !request.media)
              allowedUntil.set(key, { until: Date.now() + reuseMs, result });
            else if (!result.allowed) allowedUntil.delete(key);
            return result;
          })
          .catch((error: unknown) => {
            allowedUntil.delete(key);
            throw error;
          })
          .finally(() => inFlight.delete(key));
        inFlight.set(key, check);
        return check;
      }
    : undefined;
  const checkAuthorization = async (
    context: Context,
    request: Parameters<NonNullable<GamesHostOptions['authorize']>>[0],
    fresh = false,
  ): Promise<'allowed' | 'denied' | 'unavailable'> => {
    let outcome: AuthorizationDiagnostic['outcome'] = 'not_allowed';
    try {
      const result = await authorize?.(request, fresh);
      if (result?.allowed) {
        if (result.cacheable === true) cacheableFiles.add(context.req.raw);
        return 'allowed';
      }
    } catch (error) {
      outcome = error instanceof Error && error.name === 'TimeoutError' ? 'timeout' : 'unavailable';
    }
    reportFailure(context, {
      ...(request.gameId ? { gameId: request.gameId } : {}),
      ...(request.buildId ? { buildId: request.buildId } : {}),
      resource: authorizationResource(new URL(context.req.url).pathname),
      outcome,
    });
    return outcome === 'not_allowed' ? 'denied' : 'unavailable';
  };
  const authFailure = (context: Context, result: 'denied' | 'unavailable'): Response =>
    result === 'denied'
      ? context.text('Not Found', 404)
      : context.text('Service Unavailable', 503, { 'Retry-After': '1' });

  app.use('*', async (context, next) => {
    await next();
    if (context.res.status === 404 && !reported.has(context.req.raw)) {
      const pathname = new URL(context.req.url).pathname;
      const scopedBuild = /^\/(?:d|g|h)\//u.test(pathname);
      const gameId = scopedBuild ? context.req.param('gameId') : undefined;
      const buildId = scopedBuild ? context.req.param('buildId') : undefined;
      reportFailure(context, {
        ...(gameId && isServableId(gameId) ? { gameId } : {}),
        ...(buildId && isServableId(buildId) ? { buildId } : {}),
        resource: authorizationResource(pathname),
        outcome: fileChecks.has(context.req.raw) ? 'file_miss' : 'not_found',
      });
    }
  });
  const secureResponse: MiddlewareHandler = async (context, next) => {
    await next();
    const url = new URL(context.req.url);
    for (const [name, value] of gameHeaderEntries) {
      context.res.headers.set(name, value);
    }
    if (/^\/(?:g|p|d|l)\//u.test(url.pathname) && url.searchParams.get(WASM_THREADS_PARAM) === '1') {
      const type = context.res.headers.get('Content-Type');
      const script = type?.startsWith('text/javascript');
      if (script) context.res.headers.append('Vary', 'Sec-Fetch-Dest');
      const worker = script && context.req.header('Sec-Fetch-Dest') === 'worker';
      const isolatedDocument = type?.startsWith('text/html');
      // A dedicated worker script needs its own COEP when it is fetched from an isolated document.
      if (worker || isolatedDocument)
        context.res.headers.set(
          'Cross-Origin-Embedder-Policy',
          crossOriginIsolationHeaders['Cross-Origin-Embedder-Policy'],
        );
    }
    /* /a/ too: an opaque-origin draft frame fetches shared-blob URLs it builds at runtime (Goblin Cellar's manifest). */
    if (/^\/a\//u.test(url.pathname)) context.res.headers.set('Access-Control-Allow-Origin', '*');
    // A game's loading track: the app fetches and plays it on its own AudioContext while the game loads (#1668).
    if (/^\/g\/[^/]+\/[^/]+\/media\/[a-zA-Z0-9_-]+\.mp3$/u.test(url.pathname))
      context.res.headers.set('Access-Control-Allow-Origin', '*');
    if (/^\/(?:p|d|l)\/|^\/diag\/audio\/sandboxed\.html$/u.test(url.pathname)) {
      context.res.headers.set('Access-Control-Allow-Origin', '*');
      const policy = context.res.headers.get('Content-Security-Policy');
      /* A sandboxed frame has an opaque origin, and WebKit (every iPhone browser) then matches 'self' against nothing:
       * Safari refused the draft frame's own asset manifest and files, and every game showed "Try again" for its owner
       * (2026-11-29). Chromium matches 'self' to the URL's origin, so only WebKit failed. Name this host explicitly. */
      const scoped =
        policy && options.gamesOrigin ? policy.replaceAll("'self'", `'self' ${options.gamesOrigin}`) : policy;
      if (scoped)
        context.res.headers.set('Content-Security-Policy', `${scoped}; sandbox allow-scripts allow-pointer-lock`);
    }
    if (/^\/h(?:p|l)?\//u.test(url.pathname)) {
      context.res.headers.set('Cache-Control', 'no-store');
      if (
        (context.res.status === 200 || context.res.status === 206) &&
        !context.res.headers.has('X-OGM-Transformed-Integrity')
      ) {
        const path = new URL(context.req.url).pathname;
        context.res.headers.set(
          'X-OGM-Transformed-Integrity',
          /^\/hl\/[^/]+\/[^/]+\/[^/]+\/index\.html$/u.test(path) ? 'unverifiable' : 'identity',
        );
      }
    } else if (
      context.res.status === 200 &&
      cacheableFiles.has(context.req.raw) &&
      immutableFiles.has(context.req.raw)
    ) {
      context.res.headers.set('Cache-Control', 'private, max-age=31536000, immutable');
    } else if (context.res.status !== 200 || /^(?:\/p\/|\/d\/|\/l\/|\/g\/|\/a\/|\/diag\/)/u.test(url.pathname)) {
      context.res.headers.set('Cache-Control', 'no-store');
    } else if (url.pathname === '/game-cache.js') {
      context.res.headers.set('Cache-Control', 'no-cache');
    }
    context.res.headers.delete('set-cookie');
  };
  app.use('/g/*', secureResponse);
  app.use('/p/*', secureResponse);
  app.use('/l/*', secureResponse);
  app.use('/d/*', secureResponse);
  app.use('/h/*', secureResponse);
  app.use('/hp/*', secureResponse);
  app.use('/hl/*', secureResponse);
  app.use('/a/*', secureResponse);
  app.use('/game-cache.js', secureResponse);
  app.use('/diag/*', secureResponse);
  app.get('/diag/audio/frame.js', (c) =>
    c.body(AUDIO_DIAG_JS, 200, { 'Content-Type': 'text/javascript; charset=utf-8' }),
  );
  app.get('/diag/audio/:mode', (c) =>
    ['sandboxed.html', 'open.html'].includes(c.req.param('mode')) ? c.html(AUDIO_DIAG_HTML) : c.text('Not Found', 404),
  );

  mountCardMedia(app, options.root, checkAuthorization, authFailure, serveFile);
  // The rollout never reopens public build or pack URLs.
  app.use('/g/*', async (c, next) => (options.requireGameGrants ? c.text('Not Found', 404) : next()));
  app.use('/a/*', async (c, next) => (options.requireGameGrants ? c.text('Not Found', 404) : next()));
  const allowLegacyFrameAssets = options.allowLegacyFrameAssets ?? !options.requireGameGrants;
  for (const route of ['/d/*', '/p/*', '/l/*'])
    app.use(route, async (c, next) => (allowLegacyFrameAssets ? next() : c.text('Not Found', 404)));

  app.get('/healthz', (context) =>
    context.json(
      {
        ok: true,
        service: 'games-host',
        uptimeSec: Math.floor(uptimeSec()),
        version: options.version,
      },
      200,
      healthHeaders(),
    ),
  );

  // The POST body binds one frame channel. It does not authorize game or asset bytes.
  app.post('/frame-bootstrap/:gameId/:buildId/index.html', (context) =>
    frameBootstrap(
      context.req.raw,
      options.appOrigin,
      context.req.param('gameId'),
      context.req.param('buildId'),
      options.frameRuntimeSource ?? '',
    ),
  );

  const serveGame: Handler = async (context) => {
    const gameId = context.req.param('gameId') ?? '';
    const buildId = context.req.param('buildId') ?? '';
    let directory: string;
    try {
      const isHeaderPreview = new URL(context.req.url).pathname.startsWith('/hp/');
      if (isHeaderPreview) {
        if (!isServableId(gameId) || !/^preview-[0-9a-f-]{36}$/u.test(buildId)) return context.text('Not Found', 404);
        directory = join(options.root, '.previews', gameId, '.builds', buildId);
      } else {
        if (buildId.startsWith('preview-')) return context.text('Not Found', 404);
        const previewId = new URL(context.req.url).pathname.startsWith('/p/')
          ? await options.resolvePreview?.(gameId, buildId).catch(() => null)
          : undefined;
        directory = new URL(context.req.url).pathname.startsWith('/p/')
          ? previewId
            ? ((await previewDirectory(options.root, gameId, previewId)) ?? '')
            : ''
          : buildDir(options.root, gameId, buildId);
        if (buildId.startsWith('pv-') && !new URL(context.req.url).pathname.startsWith('/p/'))
          return context.text('Not Found', 404);
        if (!directory) return context.text('Not Found', 404);
      }
    } catch (error) {
      if (error instanceof BadId) {
        return context.text('Not Found', 404);
      }
      throw error;
    }

    if (!(await isComplete(directory))) {
      if (new URL(context.req.url).pathname.startsWith('/d/'))
        reportFailure(context, {
          gameId,
          buildId,
          resource: authorizationResource(new URL(context.req.url).pathname),
          outcome: 'incomplete',
        });
      return context.text('Not Found', 404);
    }

    const isHeaderGrant = /^\/h(?:p)?\//u.test(new URL(context.req.url).pathname);
    const isDraft = isHeaderGrant || new URL(context.req.url).pathname.startsWith('/d/');
    const grant = isDraft && !isHeaderGrant ? context.req.param('grant') : undefined;
    const url = new URL(context.req.url);
    if (
      isHeaderGrant &&
      !verifyArtifactProof(
        context.req.header('x-ogm-artifact-proof') ?? '',
        context.req.method,
        url.pathname + url.search,
      )
    )
      return context.text('Not Found', 404);
    if (isDraft && !isHeaderGrant && (!grant || !/^[A-Za-z0-9_-]{43,2048}$/u.test(grant))) {
      reportFailure(context, {
        gameId,
        buildId,
        resource: authorizationResource(new URL(context.req.url).pathname),
        outcome: 'invalid_grant',
      });
      return context.text('Not Found', 404);
    }
    if (!isHeaderGrant && !new URL(context.req.url).pathname.startsWith('/p/') && (options.releaseGate || isDraft)) {
      const rawPath = new URL(context.req.url).pathname
        .split('/')
        .slice(isDraft && !isHeaderGrant ? 5 : 4)
        .join('/');
      let path: string;
      try {
        path = decodeURIComponent(rawPath);
      } catch {
        return context.text('Not Found', 404);
      }
      const cacheCandidate =
        isDraft &&
        (/^a\/[0-9a-f]{64}\.[a-z0-9]{1,12}$/u.test(path) ||
          /^assets\/[a-zA-Z0-9_-]+-[a-zA-Z0-9_-]{8,}\.[a-zA-Z0-9]+$/u.test(path));
      const result = await checkAuthorization(
        context,
        { gameId, buildId, ...(grant ? { grant } : {}) },
        cacheCandidate,
      );
      if (result !== 'allowed') return authFailure(context, result);
    }
    const isPreview = new URL(context.req.url).pathname.startsWith('/p/');
    fileChecks.add(context.req.raw);
    const draftIndex = !isPreview ? await artifactBlobIndex(directory, gameId, buildId) : undefined;
    const forkSource =
      draftIndex?.source && (draftIndex.source.gameId !== gameId || draftIndex.source.buildId !== buildId)
        ? draftIndex.source
        : undefined;

    const urlPath = new URL(context.req.url).pathname
      .split('/')
      .slice(isDraft && !isHeaderGrant ? 5 : 4)
      .join('/');
    if (
      !isPreview &&
      !isDraft &&
      !forkSource &&
      (urlPath === '' || urlPath === 'index.html') &&
      !new URL(context.req.url).searchParams.has('frameObserver')
    ) {
      const raw = await readFile(join(directory, 'assets/cache-plan.json'), 'utf8').catch(() => null);
      if (raw !== null) {
        try {
          const plan = cachePlanSchema.safeParse(JSON.parse(raw) as unknown);
          const entry = plan.success
            ? plan.data.entries.find(({ sourcePath }) => sourcePath === 'index.html')
            : undefined;
          const address = entry && /^\/a\/([0-9a-f]{64})\.[a-z0-9]{1,12}$/u.exec(entry.url);
          if (entry && address?.[1] === entry.sha256) return context.redirect(entry.url, 308);
        } catch {
          // A malformed optional cache plan must not make an otherwise servable legacy build unavailable.
        }
      }
    }
    if (urlPath === FRAME_OBSERVER_FILE)
      return context.body(FRAME_OBSERVER, 200, { 'content-type': 'text/javascript; charset=utf-8' });
    if (urlPath === AUDIO_OUTPUT_FILE)
      return context.body(AUDIO_OUTPUT, 200, { 'content-type': 'text/javascript; charset=utf-8' });
    if (urlPath === ENTRY_AUDIO_FILE)
      return context.body(ENTRY_AUDIO, 200, { 'content-type': 'text/javascript; charset=utf-8' });
    if ((isPreview || isDraft) && urlPath === PREVIEW_BOOTSTRAP_FILE)
      return context.body(PREVIEW_BOOTSTRAP, 200, { 'content-type': 'text/javascript; charset=utf-8' });
    const lookup = await lookupBuildFile(directory, urlPath).catch(() => undefined);
    if (!lookup) return context.text('Service Unavailable', 503);
    let file = 'path' in lookup ? lookup.path : null;
    if (isDraft && /^a\/[0-9a-f]{64}\.[a-z0-9]{1,12}$/u.test(urlPath)) {
      const name = urlPath.slice(2);
      if (draftIndex?.names.has(name) || draftIndex?.privateNames.has(name)) {
        const binary = !isCompressiblePath(name) && !name.endsWith('.svg');
        if (file === null && draftIndex.names.has(name)) {
          file = blobPath(options.root, name);
          if (!(await regularFileStat(file)))
            return context.text('Not Found', 404, { 'x-ogm-artifact-status': 'missing' });
        }
        if (
          file &&
          binary &&
          cacheableFiles.has(context.req.raw) &&
          !(isWasmRuntimeAsset(file) && (await findBrotliSidecar(context, file))) &&
          (await isVerifiedAsset(file, name.slice(0, 64)))
        ) {
          immutableFiles.add(context.req.raw);
        }
      }
    }
    if (file === null) {
      // Only a complete build whose request passed authorization can attest that a file is missing.
      return context.text(
        'Not Found',
        404,
        'missing' in lookup && lookup.missing ? { 'x-ogm-artifact-status': 'missing' } : {},
      );
    }

    // resolveFile returns a real path, maybe in a fork's source directory; URLs must follow the requested build path.
    const decodedPath = decodeURIComponent(urlPath);
    const relativePath = !decodedPath || decodedPath.endsWith('/') ? `${decodedPath}index.html` : decodedPath;
    const markHashedAsset = async () => {
      const hash = draftIndex?.hashedAssets.get(relativePath);
      if (!isDraft || !hash || !cacheableFiles.has(context.req.raw)) return;
      // A precompressed sidecar is served independently and has not been checked against the plan.
      const sidecar = await findBrotliSidecar(context, file!);
      if (!sidecar && (await isVerifiedAsset(file!, hash))) immutableFiles.add(context.req.raw);
    };
    const observeFrame = new URL(context.req.url).searchParams.get('frameObserver') === '2';
    if ((isPreview || observeFrame) && relativePath === 'index.html') {
      const bytes = await readFile(file).catch(() => null);
      if (bytes === null) return context.text('Not Found', 404);
      let html = bytes.toString('utf8');
      if (isPreview || isDraft) html = bootstrapPreviewHtml(html);
      if (observeFrame)
        html = observeFrameHtml(
          html,
          options.audioOutput !== false,
          new URL(context.req.url).searchParams.get('entryAudio') === 'hold',
        );
      if (isDraft) html = scopeLegacyAssets(html, gameId, buildId, 'index.html', draftIndex?.source);
      else if (forkSource) html = scopeForkAssets(html, gameId, buildId, forkSource, false, true);
      if (isHeaderGrant && html !== bytes.toString('utf8'))
        context.header('X-OGM-Transformed-Integrity', transformedIntegrity(bytes, html));
      context.header('content-type', 'text/html; charset=utf-8');
      return context.req.method === 'HEAD' ? context.body(null, 200) : context.body(html, 200);
    }
    if ((isDraft || !!forkSource) && /\.(?:html|js|mjs|css|json|svg)$/u.test(relativePath)) {
      const scope = `${gameId}\0${buildId}\0${relativePath}\0${draftIndex?.source?.gameId ?? ''}\0${draftIndex?.source?.buildId ?? ''}\0${isDraft}`;
      const roots = [
        `/g/${encodeURIComponent(gameId)}/${encodeURIComponent(buildId)}/`,
        ...(draftIndex?.source
          ? [`/g/${encodeURIComponent(draftIndex.source.gameId)}/${encodeURIComponent(draftIndex.source.buildId)}/`]
          : []),
      ];
      const rewrite = (text: string) =>
        isDraft
          ? scopeLegacyAssets(text, gameId, buildId, relativePath, draftIndex?.source, relativePath.endsWith('.css'))
          : forkSource
            ? scopeForkAssets(
                text,
                gameId,
                buildId,
                forkSource,
                relativePath.endsWith('.css'),
                /\.(?:html|svg)$/u.test(relativePath),
              )
            : text;
      const scan =
        relativePath === 'index.html' ? undefined : await scanLegacyText(file, scope, roots, rewrite, isHeaderGrant);
      if (scan?.status === 'missing') return context.text('Not Found', 404);
      if (scan?.status === 'unchanged') {
        await markHashedAsset();
        return serveFile(context, file, { ETag: `"${buildId}:${encodeURIComponent(relativePath)}"` });
      }
      if (scan?.status === 'rewritten' && isHeaderGrant && !scan.integrity) return context.text('Unavailable', 503);
      if (scan?.status === 'rewritten')
        return serveTransformed(context, scan.text, mimeForPath(file), isHeaderGrant ? scan.integrity : undefined);
      const bytes = await readFile(file).catch(() => null);
      if (bytes === null) return context.text('Not Found', 404);
      let text = bytes.toString('utf8');
      const original = text;
      if (relativePath === 'index.html' && isDraft) text = bootstrapPreviewHtml(text);
      text = rewrite(text);
      if (text === original) {
        await markHashedAsset();
        return serveFile(context, file, { ETag: `"${buildId}:${encodeURIComponent(relativePath)}"` });
      }
      return serveTransformed(
        context,
        text,
        mimeForPath(file),
        isHeaderGrant ? transformedIntegrity(bytes, text) : undefined,
      );
    }
    await markHashedAsset();
    return serveFile(context, file, {
      ETag: `"${buildId}:${encodeURIComponent(relativePath)}"`,
    });
  };

  const serveBlob: Handler = async (context) => {
    const file = context.req.param('file') ?? '';
    let path: string;
    try {
      path = blobPath(options.root, file);
    } catch (error) {
      if (error instanceof BadBlobName) {
        return context.text('Not Found', 404);
      }
      throw error;
    }

    if (options.releaseGate) {
      const result = await checkAuthorization(context, { blob: file });
      if (result !== 'allowed') return authFailure(context, result);
    }
    fileChecks.add(context.req.raw);
    return serveFile(context, path, { ETag: `"${file.slice(0, 64)}"` });
  };

  app.on(['GET', 'HEAD'], '/g/:gameId/:buildId', async (context) => {
    const gameId = context.req.param('gameId') ?? '';
    const buildId = context.req.param('buildId') ?? '';
    try {
      buildDir(options.root, gameId, buildId);
    } catch (error) {
      if (error instanceof BadId) {
        return context.text('Not Found', 404);
      }
      throw error;
    }
    if (options.releaseGate) {
      const result = await checkAuthorization(context, { gameId, buildId });
      if (result !== 'allowed') return authFailure(context, result);
    }
    return context.redirect(`/g/${gameId}/${buildId}/`, 308);
  });
  app.on(['GET', 'HEAD'], '/g/:gameId/:buildId/*', serveGame);
  app.on(['GET', 'HEAD'], '/d/:gameId/:buildId/:grant/*', serveGame);
  app.on(['GET', 'HEAD'], '/h/:gameId/:buildId/*', serveGame);
  app.on(['GET', 'HEAD'], '/hp/:gameId/:buildId/*', serveGame);
  app.on(['GET', 'HEAD'], '/hl/:gameId/:accessId/:version/*', async (context, next) => {
    const url = new URL(context.req.url);
    if (
      !verifyArtifactProof(
        context.req.header('x-ogm-artifact-proof') ?? '',
        context.req.method,
        url.pathname + url.search,
      )
    )
      return context.text('Not Found', 404);
    return liveAsset(options.root, async (_gameId, accessId) => accessId, options.audioOutput !== false)(context, next);
  });
  app.on(['GET', 'HEAD'], '/p/:gameId/:buildId/*', serveGame);
  app.on(['GET', 'HEAD'], '/l/:gameId/:accessId', liveEntry(options.root, options.resolvePreview));
  app.on(['GET', 'HEAD'], '/l/:gameId/:accessId/', liveEntry(options.root, options.resolvePreview));
  app.on(['GET', 'HEAD'], '/l/:gameId/:accessId/:version/*', liveAsset(options.root, options.resolvePreview));
  app.on(['GET', 'HEAD'], '/a/:file', serveBlob);
  app.on(['GET', 'HEAD'], '/game-cache.js', (context) =>
    serveFile(context, options.workerScript, { 'Service-Worker-Allowed': '/g/' }),
  );

  app.notFound((context) => context.text('Not Found', 404, { 'Cache-Control': 'no-store' }));

  return app;
}

function serveTransformed(context: Context, text: string, contentType: string, integrity?: string): Response {
  const headers = new Headers({ 'Content-Type': contentType, Vary: 'Accept-Encoding' });
  if (integrity) headers.set('X-OGM-Transformed-Integrity', integrity);
  const encoding = preferredEncoding(context.req.header('Accept-Encoding'));
  if (encoding) headers.set('Content-Encoding', encoding);
  if (context.req.method === 'HEAD') return new Response(null, { headers });
  let body: Readable = Readable.from([Buffer.from(text)]);
  if (encoding === 'br') body = body.pipe(createBrotliCompress({ params: { [zlib.BROTLI_PARAM_QUALITY]: 5 } }));
  else if (encoding === 'gzip') body = body.pipe(createGzip());
  return new Response(Readable.toWeb(body) as unknown as BodyInit, { headers });
}

function scopeLegacyAssets(
  text: string,
  gameId: string,
  buildId: string,
  file: string,
  source?: { gameId: string; buildId: string },
  css = false,
): string {
  const old = `/g/${encodeURIComponent(gameId)}/${encodeURIComponent(buildId)}/`;
  const sourcePath = source ? `/g/${encodeURIComponent(source.gameId)}/${encodeURIComponent(source.buildId)}/` : old;
  const relativeFile = (target: string) => {
    const path = posix.relative(posix.dirname(file), target);
    return path.startsWith('.') ? path : `./${path}`;
  };
  return rewriteRootReferences(
    text,
    (value, moduleRelative) => {
      if (value.startsWith(old) || value.startsWith(sourcePath)) {
        const target = value.slice(value.startsWith(old) ? old.length : sourcePath.length);
        return css || moduleRelative ? relativeFile(target) : `./${target}`;
      }
      return value.replace(/^\/a\/([0-9a-f]{64}\.[a-z0-9]{1,12})(?=$|[?#])/u, (_match, name: string) =>
        css || moduleRelative ? relativeFile(`a/${name}`) : `./a/${name}`,
      );
    },
    css,
    /\.(?:html|svg)$/u.test(file),
  );
}

function scopeForkAssets(
  text: string,
  gameId: string,
  buildId: string,
  source: { gameId: string; buildId: string },
  css = false,
  html = false,
): string {
  const from = `/g/${encodeURIComponent(source.gameId)}/${encodeURIComponent(source.buildId)}/`;
  const to = `/g/${encodeURIComponent(gameId)}/${encodeURIComponent(buildId)}/`;
  return rewriteRootReferences(
    text,
    (value) => (value.startsWith(from) ? to + value.slice(from.length) : value),
    css,
    html,
  );
}

// Preview access IDs are short-lived capabilities issued only by the authorized review API. Resolve every request
// against ticket and history records so answering or replacing a preview revokes its previous capability.
async function previewDirectory(root: string, gameId: string, accessId: string): Promise<string | null> {
  buildDir(root, gameId, 'preview-check');
  if (!/^pv-[0-9a-f-]{36}$/u.test(accessId)) return null;
  const directory = join(root, '.previews', gameId);
  const names = await readdir(directory).catch(() => [] as string[]);
  const historyDir = join(directory, '.history');
  const history = await readdir(historyDir).catch(() => [] as string[]);
  const files = [
    ...names.filter((entry) => /^[1-9]\d{0,15}\.json$/u.test(entry)).map((name) => join(directory, name)),
    ...history.filter((entry) => /^preview-[0-9a-f-]{36}\.json$/u.test(entry)).map((name) => join(historyDir, name)),
  ];
  for (const file of files) {
    const raw = await readFile(file, 'utf8').catch(() => '');
    let row: { gameId?: unknown; accessId?: unknown; accessExpiresAt?: unknown; buildId?: unknown; answered?: unknown };
    try {
      row = JSON.parse(raw) as typeof row;
    } catch {
      continue;
    }
    if (
      row.gameId !== gameId ||
      row.accessId !== accessId ||
      typeof row.answered !== 'boolean' ||
      typeof row.accessExpiresAt !== 'string' ||
      !Number.isFinite(Date.parse(row.accessExpiresAt)) ||
      Date.parse(row.accessExpiresAt) <= Date.now()
    )
      continue;
    if (typeof row.buildId !== 'string' || !/^preview-[0-9a-f-]{36}$/u.test(row.buildId)) return null;
    return join(directory, '.builds', row.buildId);
  }
  return null;
}

async function serveFile(
  context: Context,
  file: string,
  extraHeaders: Readonly<Record<string, string>> = {},
): Promise<Response> {
  const fileStat = await regularFileStat(file);
  if (fileStat === null) {
    return context.text('Not Found', 404);
  }

  const headers = new Headers({
    'Content-Type': mimeForPath(file),
    ...extraHeaders,
  });
  if (mimeForPath(file) === 'video/mp4') {
    headers.set('Accept-Ranges', 'bytes');
    const range = context.req.method === 'GET' ? context.req.header('Range') : undefined;
    const ifRange = context.req.header('If-Range');
    if (range && (!ifRange || ifRange === headers.get('ETag'))) {
      const match = /^bytes=(\d*)-(\d*)$/.exec(range);
      if (match && (match[1] || match[2])) {
        const suffix = !match[1];
        const start = suffix ? Math.max(0, fileStat.size - Number(match[2])) : Number(match[1]);
        const end = suffix || !match[2] ? fileStat.size - 1 : Math.min(Number(match[2]), fileStat.size - 1);
        if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start > end || start >= fileStat.size) {
          headers.set('Content-Range', `bytes */${fileStat.size}`);
          return new Response(null, { headers, status: 416 });
        }
        headers.set('Content-Range', `bytes ${start}-${end}/${fileStat.size}`);
        headers.set('Content-Length', String(end - start + 1));
        const stream = createReadStream(file, { start, end });
        return new Response(Readable.toWeb(stream) as unknown as BodyInit, { headers, status: 206 });
      }
    }
  }
  let bodyFile = file;
  let bodySize: number | undefined = fileStat.size;
  let encoding: 'br' | 'gzip' | null = null;

  const compressible = isCompressiblePath(file);
  if (compressible || isWasmRuntimeAsset(file)) {
    headers.set('Vary', 'Accept-Encoding');
    const sidecar = await findBrotliSidecar(context, file);
    if (sidecar) {
      encoding = 'br';
      bodyFile = `${file}.br`;
      bodySize = sidecar.size;
    } else if (compressible) {
      encoding = preferredEncoding(context.req.header('Accept-Encoding'));
      if (encoding) bodySize = undefined;
    }
  }

  if (encoding !== null) {
    headers.set('Content-Encoding', encoding);
  }
  if (bodySize === undefined) {
    headers.delete('Content-Length');
  } else {
    headers.set('Content-Length', String(bodySize));
  }

  if (context.req.method === 'HEAD') {
    return new Response(null, { headers, status: 200 });
  }

  let body: Readable = createReadStream(bodyFile);
  if (encoding === 'br' && bodyFile === file) {
    // Node's default Brotli quality (11) took 38 s to stream a 5.4 MB game bundle, so the game sat blank; quality 5 is
    // a few hundred ms and still well under gzip's size.
    body = body.pipe(createBrotliCompress({ params: { [zlib.BROTLI_PARAM_QUALITY]: 5 } }));
  } else if (encoding === 'gzip') {
    body = body.pipe(createGzip());
  }
  return new Response(Readable.toWeb(body) as unknown as BodyInit, { headers, status: 200 });
}

function isWasmRuntimeAsset(file: string): boolean {
  return /\.(?:wasm|data)$/iu.test(file);
}

async function findBrotliSidecar(context: Context, file: string): Promise<Stats | null> {
  const compressible = isCompressiblePath(file);
  if (
    (!compressible && !isWasmRuntimeAsset(file)) ||
    preferredEncoding(context.req.header('Accept-Encoding'), { gzip: compressible }) !== 'br'
  )
    return null;
  try {
    // A sidecar is adjacent to the resolved build file and must be a regular file itself.
    const sidecar = await lstat(`${file}.br`);
    return sidecar.isFile() ? sidecar : null;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw error;
  }
}

async function regularFileStat(file: string): Promise<Stats | null> {
  try {
    const fileStat = await stat(file);
    return fileStat.isFile() ? fileStat : null;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      return null;
    }
    throw error;
  }
}

function preferredEncoding(header: string | undefined, { gzip: allowGzip = true } = {}): 'br' | 'gzip' | null {
  if (header === undefined) {
    return null;
  }

  const qualities = new Map<string, number>();
  for (const item of header.split(',')) {
    const [rawName, ...parameters] = item.trim().split(';');
    const name = rawName?.trim().toLowerCase();
    if (!name) continue;

    let quality = 1;
    const qualityParameter = parameters.map((value) => value.trim()).find((value) => value.startsWith('q='));
    if (qualityParameter !== undefined) {
      const parsed = Number(qualityParameter.slice(2));
      quality = Number.isFinite(parsed) && parsed >= 0 && parsed <= 1 ? parsed : 0;
    }
    qualities.set(name, Math.max(qualities.get(name) ?? 0, quality));
  }

  const wildcard = qualities.get('*') ?? 0;
  const brotli = qualities.get('br') ?? wildcard;
  const gzip = allowGzip ? (qualities.get('gzip') ?? wildcard) : 0;
  if (brotli <= 0 && gzip <= 0) {
    return null;
  }
  return brotli >= gzip ? 'br' : 'gzip';
}
