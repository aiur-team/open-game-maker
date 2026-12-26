import { createHash } from 'node:crypto';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { webDeploymentSha } from './qa-deployment.js';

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

type AudioTile = { id: string; title: string; fingerprint?: string; collection?: boolean; noPreview?: boolean };

export const CATALOGUE_SAMPLE_PER_KIND = 3;
const SAMPLE_MINUTES = 5;

/** Spread playback checks through the listing and include assets changed since the last pass. */
export function sampleCatalogueAudio(
  tiles: AudioTile[],
  previous: Record<string, string> | undefined,
  perKind = CATALOGUE_SAMPLE_PER_KIND,
): AudioTile[] {
  const selected = new Set<number>();
  const count = Math.min(perKind, tiles.length);
  for (let i = 0; i < count; i++) selected.add(count === 1 ? 0 : Math.round((i * (tiles.length - 1)) / (count - 1)));
  if (previous)
    tiles.forEach((tile, i) => {
      if (previous[tile.id] !== tile.fingerprint) selected.add(i);
    });
  return tiles.filter((_, i) => selected.has(i));
}

/**
 * The record "changed since the last pass" compares against: a selected asset that failed or was not reached is left
 * out, so the next run sees it as changed and picks it again; every other asset is recorded as seen now.
 */
export function auditedAudioSnapshot(
  all: AudioTile[],
  selected: AudioTile[],
  passed: ReadonlySet<string>,
): Record<string, string> {
  const pending = new Set(selected.filter((tile) => !passed.has(tile.id)).map((tile) => tile.id));
  const result: Record<string, string> = {};
  for (const tile of all) if (!pending.has(tile.id)) result[tile.id] = tile.fingerprint ?? '';
  return result;
}

/**
 * A sampled audit stops at its time limit and names what it left for the next run; a full audit has no limit. Each audio
 * category gets an equal share of the time left when it starts, so a long first category cannot starve the others.
 */
export class CatalogueAuditClock {
  readonly skipped: string[] = [];
  private readonly deadline: number;
  private kindDeadline = Infinity;
  private audioKindsLeft = 3;
  constructor(readonly full: boolean) {
    this.deadline = full ? Infinity : Date.now() + SAMPLE_MINUTES * 60_000;
  }
  startAudioKind() {
    const now = Date.now();
    this.kindDeadline = now + (this.deadline - now) / Math.max(1, this.audioKindsLeft--);
  }
  expired(what: string): boolean {
    if (Date.now() < Math.min(this.deadline, this.kindDeadline)) return false;
    this.skipped.push(what);
    return true;
  }
  report(): string {
    if (this.full) return 'full audit of every audio asset';
    const sampled = `sampled audit: ${CATALOGUE_SAMPLE_PER_KIND} audio per category plus those changed since the last pass`;
    if (!this.skipped.length) return sampled;
    return `${sampled}; partial: the ${SAMPLE_MINUTES} min limit stopped it before ${this.skipped.join(', ')} (checked next run)`;
  }
}

/** Fingerprints at the last pass, per audio kind, beside the other catalogue QA state. */
const snapshotFile = ['catalogue', 'audio-snapshot.json'];

export async function readAudioSnapshot(qaRoot: string): Promise<Record<string, Record<string, string>>> {
  try {
    return JSON.parse(await readFile(join(qaRoot, ...snapshotFile), 'utf8')) as Record<string, Record<string, string>>;
  } catch {
    return {}; // No baseline yet.
  }
}

export async function writeAudioSnapshot(qaRoot: string, snapshot: Record<string, Record<string, string>>) {
  const path = join(qaRoot, ...snapshotFile);
  await mkdir(dirname(path), { recursive: true });
  const temporary = `${path}.${process.pid}.tmp`;
  await writeFile(temporary, JSON.stringify(snapshot), { mode: 0o600 });
  await rename(temporary, path);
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

export async function requireCatalogueDeployment(
  app: string,
  expected: string,
  request: typeof fetch = fetch,
): Promise<void> {
  if ((await webDeploymentSha(app, request)) !== expected) throw new Error('deployment changed during the audit');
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
    const parsed = page as {
      assets: { id?: unknown; title: string; cardType?: unknown; previews?: Record<string, unknown> }[];
      nextCursor?: unknown;
    };
    for (const asset of parsed.assets) {
      if (typeof asset.id !== 'string' || !asset.id) throw new Error('audio asset has no id');
      // A collection card plays its pack's first sound, so its track row carries that sound's title.
      const collection = asset.cardType === 'collection';
      const { loop, clip, source } = asset.previews ?? {};
      result.push({
        id: asset.id,
        title: asset.title,
        fingerprint: createHash('sha256').update(JSON.stringify(asset)).digest('hex'),
        collection,
        noPreview: !collection && !loop && !clip && !source,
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
