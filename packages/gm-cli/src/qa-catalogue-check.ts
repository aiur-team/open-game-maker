import { createHash } from 'node:crypto';

/** Require a nonempty listing containing assets of the requested kind. */
export function cataloguePageProblem(body: unknown, kind: string): string | undefined {
  if (!body || typeof body !== 'object' || !('assets' in body) || !Array.isArray(body.assets) || !body.assets.length)
    return 'no assets returned';
  const matches = (actual: unknown) =>
    actual === kind || (kind === 'sprite' && (actual === 'tile' || actual === 'sheet'));
  for (const asset of body.assets) {
    if (!asset || typeof asset !== 'object' || typeof asset.title !== 'string') return 'invalid asset';
    if (!matches(asset.kind) && !(Array.isArray(asset.kinds) && asset.kinds.some(matches)))
      return 'asset does not match the selected kind';
  }
  return undefined;
}

type AudioTile = { id: string; title: string; fingerprint?: string };

/** Spread playback checks through the listing and include assets changed since the last pass. */
export function sampleCatalogueAudio(tiles: AudioTile[], previous: Record<string, string> | undefined): AudioTile[] {
  const selected = new Set<number>();
  const count = Math.min(20, tiles.length);
  for (let i = 0; i < count; i++) selected.add(count === 1 ? 0 : Math.round((i * (tiles.length - 1)) / (count - 1)));
  if (previous)
    tiles.forEach((tile, i) => {
      if (previous[tile.id] !== tile.fingerprint) selected.add(i);
    });
  return tiles.filter((_, i) => selected.has(i));
}

export function catalogueBrowserInterrupted(error: unknown, pageClosed: boolean, browserConnected: boolean): boolean {
  return (
    pageClosed ||
    !browserConnected ||
    (error instanceof Error &&
      /TargetClosedError|Target page, context or browser has been closed|page crashed/i.test(
        `${error.name}: ${error.message}`,
      ))
  );
}

/** A missing or malformed deployment marker must never be mistaken for a stable audit. */
export async function catalogueDeploymentSha(app: string, request: typeof fetch = fetch): Promise<string> {
  const response = await request(`${app}/ogm-build.json`, {
    headers: { 'cache-control': 'no-cache' },
    signal: AbortSignal.timeout(60_000),
  });
  if (!response.ok) throw new Error(`deployment marker returned ${response.status}`);
  const body: unknown = await response.json();
  if (
    !body ||
    typeof body !== 'object' ||
    !('sha' in body) ||
    typeof body.sha !== 'string' ||
    !/^[0-9a-f]{40}$/.test(body.sha)
  )
    throw new Error('invalid deployment marker');
  return body.sha;
}

export async function requireCatalogueDeployment(
  app: string,
  expected: string,
  request: typeof fetch = fetch,
): Promise<void> {
  if ((await catalogueDeploymentSha(app, request)) !== expected) throw new Error('deployment changed during the audit');
}

export type CatalogueIdentity = { generation: string; version: string; startedAtMs: number };

/** Capture the API process and projection, both of which can change independently of the web build. */
export async function catalogueIdentity(
  app: string,
  cookie: string,
  request: typeof fetch = fetch,
): Promise<CatalogueIdentity> {
  const response = await request(`${app}/api/catalog/identity`, {
    headers: { cookie, 'cache-control': 'no-cache' },
    signal: AbortSignal.timeout(60_000),
  });
  if (!response.ok) throw new Error(`catalogue identity returned ${response.status}`);
  const body: unknown = await response.json();
  if (
    !body ||
    typeof body !== 'object' ||
    !('generation' in body) ||
    typeof body.generation !== 'string' ||
    !body.generation ||
    !('version' in body) ||
    typeof body.version !== 'string' ||
    !body.version ||
    !('startedAtMs' in body) ||
    typeof body.startedAtMs !== 'number' ||
    !Number.isFinite(body.startedAtMs)
  )
    throw new Error('invalid catalogue identity');
  return { generation: body.generation, version: body.version, startedAtMs: body.startedAtMs };
}

export async function requireCatalogueIdentity(
  app: string,
  cookie: string,
  expected: CatalogueIdentity,
  request: typeof fetch = fetch,
): Promise<void> {
  const current = await catalogueIdentity(app, cookie, request);
  if (
    current.generation !== expected.generation ||
    current.version !== expected.version ||
    current.startedAtMs !== expected.startedAtMs
  )
    throw new Error('catalogue changed during the audit');
}

/** Visit every page; an invalid page or repeated cursor must fail rather than silently truncate the audit. */
export async function catalogueAudioTiles(
  first: unknown,
  kind: string,
  next: (cursor: string) => Promise<unknown>,
): Promise<AudioTile[]> {
  const result: AudioTile[] = [];
  const seen = new Set<string>();
  let page = first;
  for (;;) {
    const problem = cataloguePageProblem(page, kind);
    if (problem) throw new Error(problem);
    const parsed = page as { assets: { id?: unknown; title: string }[]; nextCursor?: unknown };
    for (const asset of parsed.assets) {
      if (typeof asset.id !== 'string' || !asset.id) throw new Error('audio asset has no id');
      result.push({
        id: asset.id,
        title: asset.title,
        fingerprint: createHash('sha256').update(JSON.stringify(asset)).digest('hex'),
      });
    }
    if (parsed.nextCursor === null) return result;
    if (typeof parsed.nextCursor !== 'string' || !parsed.nextCursor || seen.has(parsed.nextCursor))
      throw new Error('invalid or repeated catalogue cursor');
    if (seen.size >= 10_000) throw new Error('catalogue has too many pages');
    seen.add(parsed.nextCursor);
    page = await next(parsed.nextCursor);
  }
}

/** What the browser saw for one asset's audio media, so a disabled Play names its cause (#2031). */
export function catalogueAudioMedia(seen: ReadonlyMap<string, string>, id: string): string {
  const prefix = `/api/catalog/assets/${encodeURIComponent(id)}/media/`;
  const hits = [...seen].filter(([path]) => path.startsWith(prefix));
  if (!hits.length) return 'no audio request was made';
  return hits.map(([path, status]) => `${path.slice(prefix.length)} ${status}`).join(', ');
}
