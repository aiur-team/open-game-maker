import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

export const SCREENSHOT_VIEWS = ['phone', 'phone-landscape', 'tablet', 'tablet-landscape', 'desktop'] as const;
type View = (typeof SCREENSHOT_VIEWS)[number];
type CaptureResult = { verdict: string; viewports: { viewport: string; still: string; failures: string[] }[] };
type Manifest = {
  version: 1;
  slug: string;
  buildId: string;
  sha: string;
  releaseId?: string;
  images: Record<string, string>;
};
export type ScreenshotBuild = { id: string; gitSha: string; releaseId: string | null };
const digest = (file: string) => createHash('sha256').update(readFileSync(file)).digest('hex');

export function validateIdentity(slug: string, buildId: string, sha: string): void {
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug)) throw new Error('invalid game slug');
  if (!/^build_[0-9A-Z]{20,}$/.test(buildId)) throw new Error('invalid build id');
  if (!/^[a-f0-9]{40}$/.test(sha)) throw new Error('build sha must be a full lowercase commit SHA');
}

/** Hosted frame URLs carry access grants, so failure text never carries a URL. */
export const withoutUrls = (text: string) => text.replace(/\b(?:https?|wss?):\/\/\S+/g, '<url>');

/** Write only a complete, passing capture. Existing evidence remains usable on capture failure. */
export async function captureScreenshots(
  root: string,
  slug: string,
  buildId: string,
  sha: string,
  capture: (dir: string, views: View[]) => Promise<CaptureResult>,
  releaseId?: string,
): Promise<void> {
  validateIdentity(slug, buildId, sha);
  const game = join(root, slug);
  mkdirSync(game, { recursive: true, mode: 0o700 });
  const staging = mkdtempSync(join(game, '.capture-'));
  try {
    const result = await capture(staging, [...SCREENSHOT_VIEWS]);
    if (result.verdict !== 'pass') {
      const why = result.viewports.flatMap((item) => item.failures.map((failure) => `${item.viewport}: ${failure}`));
      throw new Error(`hosted build capture failed: ${withoutUrls(why.join('; '))}`);
    }
    const images: Record<string, string> = {};
    for (const view of SCREENSHOT_VIEWS) {
      const entry = result.viewports.find((item) => item.viewport === view);
      if (!entry || entry.failures.length || entry.still !== `open-${view}.png`)
        throw new Error(`missing capture: ${view}`);
      images[view] = digest(join(staging, entry.still));
    }
    const manifest: Manifest = { version: 1, slug, buildId, sha, ...(releaseId ? { releaseId } : {}), images };
    writeFileSync(join(staging, 'screenshots.json'), `${JSON.stringify(manifest, null, 2)}\n`, { mode: 0o600 });
    // A unique immutable directory ensures readers never see a half-written set.
    const destination = join(game, `capture-${buildId}-${Date.now()}-${Math.random().toString(16).slice(2)}`);
    renameSync(staging, destination);
    const pointer = join(game, `.current-${process.pid}-${Date.now()}`);
    writeFileSync(pointer, `${destination.slice(game.length + 1)}\n`, { mode: 0o600 });
    renameSync(pointer, join(game, 'current'));
  } finally {
    rmSync(staging, { recursive: true, force: true });
  }
}

export function hasCurrentCapture(root: string, slug: string, build: ScreenshotBuild): boolean {
  validateIdentity(slug, build.id, build.gitSha);
  const game = join(root, slug);
  try {
    const pointer = readFileSync(join(game, 'current'), 'utf8').trim();
    if (!/^capture-build_[0-9A-Z]{20,}-\d+-[a-f0-9]+$/u.test(pointer)) return false;
    const directory = join(game, pointer);
    const capture = JSON.parse(readFileSync(join(directory, 'screenshots.json'), 'utf8')) as Manifest | null;
    return (
      capture?.version === 1 &&
      capture.slug === slug &&
      capture.buildId === build.id &&
      capture.sha === build.gitSha &&
      (capture.releaseId ?? null) === build.releaseId &&
      SCREENSHOT_VIEWS.every((view) => digest(join(directory, `open-${view}.png`)) === capture.images?.[view])
    );
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (error instanceof SyntaxError || code === 'ENOENT' || code === 'ENOTDIR') return false;
    throw error;
  }
}

type InventoryImage = {
  sha256: string;
  builds: Record<string, string | null>;
  buildShas?: Record<string, string>;
  releaseIds?: Record<string, string>;
  historical?: string[];
};
export type ScreenshotInventory = { images: Record<string, InventoryImage>; captureGames?: string[] };
export const DEFAULT_SCREENSHOT_INVENTORY = 'apps/site/screenshots.json';

export function readScreenshotInventory(file: string): ScreenshotInventory {
  return JSON.parse(readFileSync(file, 'utf8')) as ScreenshotInventory;
}

export function screenshotGames(inventory: ScreenshotInventory): string[] {
  return [
    ...new Set(
      Object.values(inventory.images).flatMap((image) =>
        Object.keys(image.builds).filter((slug) => !image.historical?.includes(slug)),
      ),
    ),
  ];
}

export function checkLiveScreenshots(inventory: string, latest: ReadonlyMap<string, ScreenshotBuild>): string[] {
  return checkInventory(inventory, (file, image, slug) => {
    const build = latest.get(slug);
    if (!build) return `${file}: ${slug} has no listed live build`;
    if (!image.builds[slug]) return `${file}: no recorded ${slug} build`;
    if (image.builds[slug] !== build.id) return `${file}: does not match the serving ${slug} build`;
    if (image.buildShas?.[slug] !== build.gitSha) return `${file}: missing or different ${slug} build SHA`;
    if (build.releaseId && image.releaseIds?.[slug] !== build.releaseId)
      return `${file}: does not match the serving ${slug} release`;
    return undefined;
  });
}

/** Check shown images against each game's latest build in the host ledger. A non-zero exit can still release later. */
export function checkScreenshots(inventory: string, ledger: string): string[] {
  const latest = new Map<string, string>();
  for (const line of readFileSync(ledger, 'utf8').split('\n').filter(Boolean)) {
    const entry = JSON.parse(line) as { slug?: unknown; build_id?: unknown };
    if (typeof entry.slug === 'string' && typeof entry.build_id === 'string') latest.set(entry.slug, entry.build_id);
  }
  return checkInventory(inventory, (file, image, slug) =>
    buildProblem(file, slug, image.builds[slug], latest.get(slug)),
  );
}

function buildProblem(
  file: string,
  slug: string,
  captured: string | null | undefined,
  published: string | undefined,
): string | undefined {
  if (!published) return `${file}: ${slug} has no published build`;
  if (!captured) return `${file}: no recorded ${slug} build`;
  if (captured !== published) return `${file}: older than the last ${slug} publish`;
  return undefined;
}

function checkInventory(
  inventory: string,
  check: (file: string, image: InventoryImage, slug: string) => string | undefined,
): string[] {
  const { images } = readScreenshotInventory(inventory);
  const failures: string[] = [];
  for (const [file, image] of Object.entries(images)) {
    const path = join(dirname(inventory), file);
    if (!existsSync(path) || digest(path) !== image.sha256) failures.push(`${file}: missing or changed`);
    if (!Object.keys(image.builds).length) failures.push(`${file}: names no game`);
    for (const slug of Object.keys(image.builds)) {
      if (image.historical?.includes(slug)) continue;
      const failure = check(file, image, slug);
      if (failure) failures.push(failure);
    }
  }
  return failures;
}
