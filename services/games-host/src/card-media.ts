import type { Context, Hono } from 'hono';

import type { AuthorizationRequest, AuthorizationResult } from './authorization-check.js';
import { artifactBlobIndex, blobPath, buildDir, isComplete, lookupBuildFile } from './layout.js';

const FILE =
  /^(?:media\/[A-Za-z0-9_-]+(?:\/[A-Za-z0-9_-]+)?|a\/[0-9a-f]{64})\.(?:png|jpe?g|gif|webp|avif|svg|mp3|mp4)$/u;
const TOKEN = /^[A-Za-z0-9_-]{43,2048}$/u;

type Check = (
  context: Context,
  request: AuthorizationRequest,
  fresh: boolean,
  onAllowed: (result: AuthorizationResult) => void,
) => Promise<'allowed' | 'denied' | 'unavailable'>;
type Failure = (context: Context, result: 'denied' | 'unavailable') => Response;
type ServeFile = (context: Context, file: string, headers: Record<string, string>) => Promise<Response>;

/* A build's card art and trailer, fetched by the app straight from this origin instead of through its /api proxy
 * (Netlify bandwidth, 2026-12-14). The API puts a token in the URL that stays the same within an issuance window, so a
 * browser's immutable copy is reused; access is still checked with the API on every request. Only media is served. */
export function mountCardMedia(app: Hono, root: string, check: Check, failure: Failure, serveFile: ServeFile): void {
  const headers = (response: Response, cacheable: boolean): Response => {
    const result = new Response(response.body, response);
    for (const [name, value] of Object.entries({
      'Cache-Control': cacheable ? 'private, max-age=31536000, immutable' : 'no-store',
      // The app plays trailer sound through WebAudio and draws their frames: both need CORS. The URL is the credential.
      'Access-Control-Allow-Origin': '*',
      'Cross-Origin-Resource-Policy': 'cross-origin',
      'Content-Security-Policy': "default-src 'none'; sandbox",
      'Referrer-Policy': 'no-referrer',
      'X-Content-Type-Options': 'nosniff',
    }))
      result.headers.set(name, value);
    return result;
  };
  const read = async (context: Context): Promise<Response> => {
    const { gameId = '', buildId = '', token = '' } = context.req.param() as Record<string, string | undefined>;
    const name = new URL(context.req.url).pathname.split('/').slice(5).join('/');
    if (!TOKEN.test(token) || !FILE.test(name)) return context.text('Not Found', 404);
    let directory: string;
    try {
      directory = buildDir(root, gameId, buildId);
    } catch {
      return context.text('Not Found', 404);
    }
    // Never a reused answer: signing out or losing access closes the URL at once.
    let selectedCardBlob = false;
    const result = await check(context, { gameId, buildId, media: token, file: name }, true, (decision) => {
      selectedCardBlob = decision.selectedCardBlob === true;
    });
    if (result !== 'allowed') return failure(context, result);
    if (!(await isComplete(directory))) return context.text('Not Found', 404);
    const fileHeaders = { ETag: `"${buildId}:${encodeURIComponent(name)}"` };
    if (selectedCardBlob && name.startsWith('a/'))
      return serveFile(context, blobPath(root, name.slice(2)), fileHeaders);
    const lookup = await lookupBuildFile(directory, name).catch(() => undefined);
    if (!lookup) return context.text('Service Unavailable', 503);
    let file = 'path' in lookup ? lookup.path : null;
    if (file === null && name.startsWith('a/')) {
      const blob = name.slice(2);
      if ((await artifactBlobIndex(directory, gameId, buildId)).names.has(blob)) file = blobPath(root, blob);
    }
    return file === null ? context.text('Not Found', 404) : serveFile(context, file, fileHeaders);
  };
  app.on(['GET', 'HEAD'], '/m/:gameId/:buildId/:token/*', async (context) => {
    const response = await read(context);
    return headers(response, response.status === 200 || response.status === 206);
  });
}
