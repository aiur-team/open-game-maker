import type { ListArtReport } from './qa-list-art.js';

export type ResourceSample = {
  url: string;
  status: number | null;
  transferSize: number;
  duration: number;
  cacheControl: string | null;
  cache: 'cache (memory/disk unknown)' | 'network' | 'unknown';
};

export type GamesCacheReport = {
  game: string;
  viewport: { width: 390; height: 844 };
  logo: ResourceSample | null;
  thumbnail: ResourceSample | null;
  gamesListApi: { url: string; status: number | null; duration: number } | null;
  /** The game itself opened twice; a missing measurement fails the report. */
  gameLoad: GameLoadReport | null;
  /** What the list shows that has no address of its own, or was downloaded again; not measured in WebKit. */
  listArt?: ListArtReport;
  ok: boolean;
};

export type CacheRun = {
  game: string;
  logoUrl?: string;
  thumbnailUrl?: string;
  resources: ResourceSample[];
  firstResources?: ResourceSample[];
  api: GamesCacheReport['gamesListApi'];
  gameLoad?: GameLoadReport;
  listArt?: ListArtReport;
};

export type BuildCacheEntry = { sourcePath: string; url: string; bytes: number; identity?: string };
export type BuildCacheSample = { url: string; transferSize: number };
export type AfterPublishReport = {
  game: string;
  buildId: string;
  previousBuildId: string;
  totalBytesTransferred: number;
  changedFiles: Array<{ path: string; from: string | null; to: string | null; bytes: number }>;
  unexpectedChanges: Array<{ path: string; from: string | null; to: string | null; bytes: number }>;
  unexpectedTransfers: Array<{ path: string; url: string; bytes: number }>;
  ok: boolean;
};

export function matchesConfiguredOrigin(requested: string, configured: string | undefined): boolean {
  if (!configured) return false;
  try {
    return new URL(requested).origin === new URL(configured).origin;
  } catch {
    return false;
  }
}

export function selectGameImageUrls(images: readonly { className: string; src: string; currentSrc: string }[]) {
  const url = (className: string) => {
    const image = images.find((candidate) => candidate.className.split(/\s+/u).includes(className));
    return image?.currentSrc || image?.src || null;
  };
  return { logo: url('game-logo'), thumbnail: url('game-cover-image') };
}

// A second load must reuse the image: a no-store file that downloads again is a failure, not an exemption (#3009).
const keptOrPrivate = (image: ResourceSample): boolean =>
  image.cache === 'cache (memory/disk unknown)' && image.transferSize === 0;

export type GameLoadSample = { url: string; bytes: number };
export type GameLoadReport = {
  firstBytes: number;
  secondBytes: number;
  /** Second-load bytes as a share of the first load's. */
  ratio: number;
  /** The largest files the second load downloaded again. */
  repeated: GameLoadSample[];
  /** App API JSON (games list, game detail) each load fetched; reported, not counted. */
  appApiBytes: { first: number; second: number };
  ok: boolean;
};

/**
 * The budget counts the game's own files (#3356). App API JSON such as `/api/v1/games` is app state the screen asks
 * for whatever the game, so it is reported beside the result instead of counted; game bytes stay under
 * `/api/v1/artifacts/`.
 */
const isAppApi = (url: string) => {
  try {
    const { pathname } = new URL(url);
    return pathname.startsWith('/api/') && !pathname.startsWith('/api/v1/artifacts/');
  } catch {
    return false;
  }
};

/** Load-twice gate: a reload of the same game in the same profile moves at most 5% of the first load's bytes. */
export function buildGameLoadReport(
  first: readonly GameLoadSample[],
  second: readonly GameLoadSample[],
): GameLoadReport {
  const total = (samples: readonly GameLoadSample[]) => samples.reduce((sum, sample) => sum + sample.bytes, 0);
  const counted = (samples: readonly GameLoadSample[]) => samples.filter((sample) => !isAppApi(sample.url));
  const firstBytes = total(counted(first));
  const secondBytes = total(counted(second));
  return {
    firstBytes,
    secondBytes,
    ratio: firstBytes ? secondBytes / firstBytes : 1,
    appApiBytes: {
      first: total(first.filter((sample) => isAppApi(sample.url))),
      second: total(second.filter((sample) => isAppApi(sample.url))),
    },
    repeated: counted(second)
      .filter((sample) => sample.bytes > 0)
      .sort((a, b) => b.bytes - a.bytes)
      .slice(0, 10),
    ok: firstBytes > 0 && secondBytes <= firstBytes * 0.05,
  };
}

/** Build the second-load report from captured browser measurements. */
export function buildGamesCacheReport(run: CacheRun): GamesCacheReport {
  const matching = (url: string | undefined) => {
    if (!url) return null;
    const second = run.resources.find((item) => item.url === url);
    const first = run.firstResources?.find((item) => item.url === url);
    return second
      ? {
          ...second,
          url: second.url.replace(/(\/[dm]\/[^/]+\/[^/]+\/)[^/]+/u, '$1<redacted>'),
          cache:
            second.cache === 'cache (memory/disk unknown)' &&
            second.transferSize === 0 &&
            first &&
            first.transferSize > 0
              ? ('cache (memory/disk unknown)' as const)
              : second.cache,
        }
      : null;
  };
  const logo = matching(run.logoUrl);
  const thumbnail = matching(run.thumbnailUrl);
  return {
    game: run.game,
    viewport: { width: 390, height: 844 },
    logo,
    thumbnail,
    gamesListApi: run.api,
    gameLoad: run.gameLoad ?? null,
    ...(run.listArt ? { listArt: run.listArt } : {}),
    ok: Boolean(
      logo &&
      thumbnail &&
      logo.status === 200 &&
      thumbnail.status === 200 &&
      keptOrPrivate(logo) &&
      keptOrPrivate(thumbnail) &&
      run.gameLoad?.ok &&
      !run.listArt?.notKept.length &&
      !run.listArt?.again.length,
    ),
  };
}

/** Compare a published build with its predecessor; content-addressed unchanged files must stay cached. */
export function buildAfterPublishReport(input: {
  game: string;
  buildId: string;
  previousBuildId: string;
  previous: readonly BuildCacheEntry[];
  current: readonly BuildCacheEntry[];
  samples: readonly BuildCacheSample[];
  expectCache?: boolean;
}): AfterPublishReport {
  const previous = new Map(input.previous.map((entry) => [entry.sourcePath, entry]));
  const display = (entry: BuildCacheEntry) =>
    input.expectCache === false && entry.identity ? `sha256:${entry.identity}` : entry.url;
  const previousUrls = new Set(input.previous.map((entry) => entry.identity ?? entry.url));
  const currentPaths = new Set(input.current.map((entry) => entry.sourcePath));
  const currentUrls = new Set(input.current.map((entry) => entry.identity ?? entry.url));
  const transferred = new Map(input.samples.map((sample) => [sample.url, sample.transferSize]));
  const addedOrChanged = input.current.flatMap((entry) => {
    const old = previous.get(entry.sourcePath);
    return previousUrls.has(entry.identity ?? entry.url)
      ? []
      : [
          {
            path: entry.sourcePath,
            from: old ? display(old) : null,
            to: display(entry),
            bytes: transferred.get(entry.url) ?? 0,
          },
        ];
  });
  const removed = input.previous.flatMap((entry) =>
    !currentPaths.has(entry.sourcePath) && !currentUrls.has(entry.identity ?? entry.url)
      ? [{ path: entry.sourcePath, from: display(entry), to: null, bytes: 0 }]
      : [],
  );
  const changedFiles = [...addedOrChanged, ...removed];
  // Entry files are revalidated on every open; everything else is fetched once per hash.
  const entryFile = (path: string) =>
    path === 'index.html' || path === 'manifest.json' || path === 'assets/manifest.json';
  const unexpectedTransfers = input.current.flatMap((entry) => {
    const bytes = transferred.get(entry.url) ?? 0;
    return input.expectCache !== false &&
      !entryFile(entry.sourcePath) &&
      previousUrls.has(entry.identity ?? entry.url) &&
      bytes > 0
      ? [{ path: entry.sourcePath, url: entry.url, bytes }]
      : [];
  });
  const unexpectedChanges = changedFiles.filter(({ path }) => !entryFile(path));
  return {
    game: input.game,
    buildId: input.buildId,
    previousBuildId: input.previousBuildId,
    totalBytesTransferred: [...new Set(input.current.map((entry) => entry.url))].reduce(
      (total, url) => total + (transferred.get(url) ?? 0),
      0,
    ),
    changedFiles,
    unexpectedChanges,
    unexpectedTransfers,
    ok: unexpectedChanges.length === 0 && unexpectedTransfers.length === 0,
  };
}
