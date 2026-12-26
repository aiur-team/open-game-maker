import { readFileSync } from 'node:fs';
import { extname, resolve } from 'node:path';

/** Slow 4G throughput: 1.6 Mbit/s = 200,000 bytes/s. */
export const SLOW_4G_BITS_PER_SECOND = 1_600_000;
/** Slow 4G round-trip latency in milliseconds. */
export const SLOW_4G_RTT_MS = 150;
/** Parallel HTTP connections per wave after the initial HTML document. */
export const SLOW_4G_CONNECTIONS = 6;
/** Decimal megabyte used by `--budget <MB>` and network throughput. */
export const SLOW_PHONE_MB_BYTES = 1_000_000;
/** Number of largest files reported. */
export const SLOW_PHONE_TOP_COUNT = 10;

/**
 * Extensions that benefit from HTTP compression (games-host precompresses web text and serves `.br` sidecars for
 * `.wasm`/`.data`; SVG, plain text, glTF JSON, WAV and BMP also ship uncompressed unless compressed).
 */
const COMPRESSIBLE_EXTENSIONS = new Set([
  '.bmp',
  '.css',
  '.data',
  '.gltf',
  '.html',
  '.js',
  '.json',
  '.map',
  '.mjs',
  '.svg',
  '.txt',
  '.wasm',
  '.wav',
  '.xml',
]);

const OTHER_VIEWPORT_TOKEN =
  /(?:^|[/._-])(desktop|tablet(?:-portrait|-landscape)?|phone-landscape|landscape)(?=[/._-]|$)/iu;
const WIDE_IMAGE_TOKEN = /(?:^|[/._-])(\d{4})w(?=[/._-]|$)/iu;
const WIDE_IMAGE_MIN_PX = 1200;

/** How much longer than in the normal load a held file is kept back. */
export const HOLD_EXTRA_MS = 10_000;

/** Kinds held back one at a time. Pictures are left out: a build does not say which ones its title shows. */
export const HELD_KINDS = ['sounds', 'music', 'video'] as const;
export type HeldKind = (typeof HELD_KINDS)[number];

/** The held kind of a build file; the build's cache plan tells music from sounds, and audio it does not list is a sound. */
export function heldKind(path: string, planKind?: string): HeldKind | undefined {
  if (/\.(?:mp4|m4v|mov|ogv|webm)$/iu.test(path)) return 'video';
  if (!/\.(?:aac|flac|m4a|mp3|oga|ogg|opus|wav)$/iu.test(path)) return undefined;
  return planKind === 'music' ? 'music' : 'sounds';
}

/** One kind's answer, from times between its first request and a title that takes a tap. */
export type HoldResult = {
  kind: HeldKind;
  result: 'not requested' | 'background' | 'waits';
  /** The files that were held back. The app downloads four at a time, so a held file also keeps later ones waiting. */
  files: { path: string; ids?: string[] }[];
  /** Files of this kind that only the normal load reached. */
  more?: number;
  normalMs?: number;
  /** Absent when the title did not open while the files were held. */
  heldMs?: number;
};

/**
 * The title waits when it opens later by half the hold or more, or not at all. A waiting title is late by the whole
 * hold and any other title by nothing, so a slow machine has five seconds of room on both sides. A game that gives up
 * on a file after some seconds is late too.
 */
export function judgeHold(normalMs: number, heldMs: number | undefined): 'background' | 'waits' {
  return heldMs !== undefined && heldMs - normalMs < HOLD_EXTRA_MS / 2 ? 'background' : 'waits';
}

export type BuildAssetMeta = {
  /** The cache plan's kind for the file, such as `sfx`, `voice` or `music`. */
  kind?: string;
  tiers: string[];
  ids: string[];
  sourcePath?: string;
};

export type SlowPhoneFile = {
  /** Normalized relative path inside the built game directory. */
  path: string;
  /** Counted bytes: `.br` sidecar size when present, otherwise raw file size. */
  bytes: number;
  /** Uncompressed file size on disk. */
  rawBytes: number;
  /** True when a `.br` sidecar beside the file was used. */
  compressed: boolean;
  /** Human-readable asset ids from `assets/cache-plan.json` or `assets/manifest.json`, when available. */
  ids?: string[];
  /** True when the file is a compressible type with no `.br` sidecar. */
  uncompressed?: boolean;
  /** Reason the file appears intended for another screen size (e.g. `desktop tier`, `for landscape`). */
  otherScreenSize?: string;
};

export type SlowPhoneFileDelta = {
  path: string;
  bytes: number;
  deltaBytes: number;
  ids?: string[];
};

export type SlowPhoneComparison = {
  goodDir: string;
  goodBytes: number;
  goodSlow4gMs: number;
  deltaBytes: number;
  /** Percentage difference relative to `--good`; `null` when `--good` downloaded 0 bytes and candidate > 0. */
  deltaPercent: number | null;
  exceeded: boolean;
  addedOrGrown: SlowPhoneFileDelta[];
};

export type SlowPhoneReport = {
  dir: string;
  files: SlowPhoneFile[];
  totalBytes: number;
  fileCount: number;
  slow4gMs: number;
  largest: SlowPhoneFile[];
  uncompressed: SlowPhoneFile[];
  otherScreenSize: SlowPhoneFile[];
  budgetMb?: number;
  budgetBytes?: number;
  comparison?: SlowPhoneComparison;
  /** What the title waits for, per kind of file. */
  holds: HoldResult[];
  failures: string[];
  verdict: 'pass' | 'fail';
};

/** Estimate cold slow-4G (1.6 Mbit/s, 150 ms RTT) download time in milliseconds from bytes and file count. */
export function estimateSlow4gMs(totalBytes: number, fileCount: number): number {
  if (fileCount <= 0 && totalBytes <= 0) return 0;
  const roundTrips = fileCount <= 0 ? 0 : 1 + Math.ceil(Math.max(0, fileCount - 1) / SLOW_4G_CONNECTIONS);
  const transferMs = (Math.max(0, totalBytes) * 8 * 1000) / SLOW_4G_BITS_PER_SECOND;
  return Math.round(roundTrips * SLOW_4G_RTT_MS + transferMs);
}

/** True when a file's extension is a compressible format that would be sent uncompressed without a `.br` sidecar. */
export function isUncompressedCandidate(filePath: string): boolean {
  return COMPRESSIBLE_EXTENSIONS.has(extname(filePath).toLowerCase());
}

/** Name the other screen size when a file's manifest tiers or path target a non-phone viewport. */
export function detectOtherScreenSize(filePath: string, tiers?: readonly string[]): string | undefined {
  if (tiers && tiers.length > 0 && !tiers.includes('*') && !tiers.includes('mobile') && !tiers.includes('low')) {
    return `${tiers.join(', ')} tier`;
  }
  const token = OTHER_VIEWPORT_TOKEN.exec(filePath)?.[1]?.toLowerCase();
  if (token) return `for ${token}`;
  const wide = WIDE_IMAGE_TOKEN.exec(filePath)?.[1];
  if (wide && Number(wide) >= WIDE_IMAGE_MIN_PX) return `for ${wide}w`;
  return undefined;
}

function normalizeAssetPath(value: string): string {
  return value.replace(/^\/+/u, '');
}

function readOptionalJson(path: string): unknown {
  try {
    return JSON.parse(readFileSync(path, 'utf8'));
  } catch {
    return null;
  }
}

function mergeMeta(
  map: Map<string, BuildAssetMeta>,
  key: string,
  tiers: readonly string[],
  ids: readonly string[],
  sourcePath?: string,
  kind?: string,
): void {
  const existing = map.get(key) ?? { tiers: [], ids: [] };
  const tierSet = new Set([...existing.tiers, ...tiers]);
  const idSet = new Set([...existing.ids, ...ids]);
  map.set(key, {
    tiers: [...tierSet].sort(),
    ids: [...idSet].sort(),
    ...((sourcePath ?? existing.sourcePath) ? { sourcePath: sourcePath ?? existing.sourcePath } : {}),
    ...((kind ?? existing.kind) ? { kind: kind ?? existing.kind } : {}),
  });
}

/** Read optional `assets/cache-plan.json` and `assets/manifest.json` for tier and human-readable id metadata. */
export function readBuildAssetInfo(dist: string): Map<string, BuildAssetMeta> {
  const info = new Map<string, BuildAssetMeta>();
  const cachePlan = readOptionalJson(resolve(dist, 'assets', 'cache-plan.json')) as {
    entries?: Array<{ url?: unknown; sourcePath?: unknown; tiers?: unknown; ids?: unknown; kind?: unknown }>;
  } | null;
  if (Array.isArray(cachePlan?.entries)) {
    for (const entry of cachePlan.entries) {
      if (typeof entry?.url !== 'string') continue;
      const tiers = Array.isArray(entry.tiers) ? entry.tiers.filter((v): v is string => typeof v === 'string') : [];
      const ids = Array.isArray(entry.ids) ? entry.ids.filter((v): v is string => typeof v === 'string') : [];
      const sourcePath = typeof entry.sourcePath === 'string' ? normalizeAssetPath(entry.sourcePath) : undefined;
      const kind = typeof entry.kind === 'string' ? entry.kind : undefined;
      mergeMeta(info, normalizeAssetPath(entry.url), tiers, ids, sourcePath, kind);
      if (sourcePath) mergeMeta(info, sourcePath, tiers, ids, sourcePath, kind);
    }
  }
  const manifest = readOptionalJson(resolve(dist, 'assets', 'manifest.json')) as {
    assets?: Record<string, { file?: Record<string, unknown>; lod?: Record<string, unknown> }>;
  } | null;
  if (manifest?.assets && typeof manifest.assets === 'object') {
    for (const [id, asset] of Object.entries(manifest.assets)) {
      if (!asset || typeof asset !== 'object') continue;
      if (asset.file && typeof asset.file === 'object') {
        for (const [tier, url] of Object.entries(asset.file)) {
          if (typeof url === 'string') mergeMeta(info, normalizeAssetPath(url), [tier], [id]);
        }
      }
      if (asset.lod && typeof asset.lod === 'object') {
        for (const [tier, urls] of Object.entries(asset.lod)) {
          if (!Array.isArray(urls)) continue;
          for (const url of urls) {
            if (typeof url === 'string') mergeMeta(info, normalizeAssetPath(url), [tier], [id]);
          }
        }
      }
    }
  }
  return info;
}

/** Classify one measured file using optional manifest/cache-plan metadata. */
export function classifySlowPhoneFile(
  entry: { path: string; bytes: number; rawBytes: number; compressed: boolean },
  meta?: BuildAssetMeta,
): SlowPhoneFile {
  const uncompressed = !entry.compressed && isUncompressedCandidate(entry.path);
  const otherScreenSize =
    detectOtherScreenSize(entry.path, meta?.tiers) ??
    (meta?.sourcePath ? detectOtherScreenSize(meta.sourcePath, meta.tiers) : undefined);
  return {
    path: entry.path,
    bytes: entry.bytes,
    rawBytes: entry.rawBytes,
    compressed: entry.compressed,
    ...(meta?.ids.length ? { ids: meta.ids } : {}),
    ...(uncompressed ? { uncompressed: true } : {}),
    ...(otherScreenSize ? { otherScreenSize } : {}),
  };
}

/** `assets/index-DrgfVnG4.js` is `assets/index.js` in every build; its hash changes with each code edit. */
function withoutBundleHash(path: string): string {
  return path.replace(/^(assets\/.+)-[\w-]{8}(\.\w+)$/u, '$1$2');
}

function bySizeDesc(a: { bytes: number; path: string }, b: { bytes: number; path: string }): number {
  return b.bytes - a.bytes || a.path.localeCompare(b.path);
}

/** Build the complete report and pass/fail verdict from the files finished before the loading screen closed. */
export function buildSlowPhoneReport(
  dir: string,
  files: readonly SlowPhoneFile[],
  options: { budgetMb?: number; good?: SlowPhoneReport; holds?: HoldResult[] } = {},
): SlowPhoneReport {
  const sorted = [...files].sort(bySizeDesc);
  const totalBytes = sorted.reduce((sum, file) => sum + file.bytes, 0);
  const fileCount = sorted.length;
  const slow4gMs = estimateSlow4gMs(totalBytes, fileCount);
  const largest = sorted.slice(0, SLOW_PHONE_TOP_COUNT);
  const uncompressed = sorted.filter((file) => file.uncompressed === true);
  const otherScreenSize = sorted.filter((file) => typeof file.otherScreenSize === 'string');
  const holds = options.holds ?? [];
  const failures = holds
    .filter(({ result }) => result === 'waits')
    .map(
      ({ kind, files: held, more }) =>
        `the title waits for ${kind}: ${held.map(labelFile).join(', ')}${more ? ` and ${more} more behind them` : ''}`,
    );

  let budgetMb: number | undefined;
  let budgetBytes: number | undefined;
  if (options.budgetMb !== undefined) {
    budgetMb = options.budgetMb;
    budgetBytes = Math.round(budgetMb * SLOW_PHONE_MB_BYTES);
    if (totalBytes > budgetBytes) {
      failures.push(
        `total ${formatBytes(totalBytes)} (${totalBytes} B) exceeds budget ${budgetMb} MB (${budgetBytes} B)`,
      );
    }
  }

  let comparison: SlowPhoneComparison | undefined;
  if (options.good) {
    const goodBytes = options.good.totalBytes;
    const deltaBytes = totalBytes - goodBytes;
    // Exact integer check: candidate > good * 1.10 without floating-point rounding drift.
    const exceeded = goodBytes === 0 ? totalBytes > 0 : totalBytes * 10 > goodBytes * 11;
    const deltaPercent = goodBytes > 0 ? Math.round((deltaBytes / goodBytes) * 1000) / 10 : totalBytes > 0 ? null : 0;
    const goodBytesOf = new Map(options.good.files.map((file) => [withoutBundleHash(file.path), file.bytes]));
    for (const file of options.good.files) goodBytesOf.set(file.path, file.bytes);
    const addedOrGrown = sorted
      .map((file) => ({
        path: file.path,
        bytes: file.bytes,
        deltaBytes: file.bytes - (goodBytesOf.get(file.path) ?? goodBytesOf.get(withoutBundleHash(file.path)) ?? 0),
        ...(file.ids?.length ? { ids: file.ids } : {}),
      }))
      .filter((entry) => entry.deltaBytes > 0)
      .sort((a, b) => b.deltaBytes - a.deltaBytes || a.path.localeCompare(b.path));
    comparison = {
      goodDir: options.good.dir,
      goodBytes,
      goodSlow4gMs: options.good.slow4gMs,
      deltaBytes,
      deltaPercent,
      exceeded,
      addedOrGrown,
    };
    if (exceeded) {
      const pct = deltaPercent === null ? '>10 %' : `+${deltaPercent.toFixed(1)} %`;
      failures.push(
        `total ${formatBytes(totalBytes)} is ${pct} larger than --good ${formatBytes(goodBytes)} (limit +10 %)`,
      );
    }
  }

  return {
    dir,
    files: sorted,
    totalBytes,
    fileCount,
    slow4gMs,
    largest,
    uncompressed,
    otherScreenSize,
    ...(budgetMb !== undefined ? { budgetMb, budgetBytes } : {}),
    ...(comparison ? { comparison } : {}),
    holds,
    failures,
    verdict: failures.length ? 'fail' : 'pass',
  };
}

function formatBytes(bytes: number): string {
  if (bytes >= SLOW_PHONE_MB_BYTES) return `${(bytes / SLOW_PHONE_MB_BYTES).toFixed(2)} MB`;
  if (bytes >= 1_000) return `${(bytes / 1_000).toFixed(1)} KB`;
  return `${bytes} B`;
}

function labelFile(file: { path: string; ids?: string[] }): string {
  return file.ids?.length ? `${file.path} (${file.ids.join(', ')})` : file.path;
}

function formatHold({ kind, result, files, normalMs, heldMs }: HoldResult): string {
  if (result === 'not requested') return `${kind}: not requested`;
  const seconds = (ms?: number) => (ms === undefined ? 'not opened' : `${(ms / 1000).toFixed(1)} s`);
  const held = `${files.length} held; title after first request: ${seconds(normalMs)}, held: ${seconds(heldMs)}`;
  return `${kind}: ${result === 'waits' ? 'the title waits for them' : 'load in the background'} (${held})`;
}

/** Human-readable lines printed by `gm qa slow-phone`. */
export function formatSlowPhoneReport(report: SlowPhoneReport): string[] {
  const lines: string[] = [
    ...report.holds.map(formatHold),
    `total: ${formatBytes(report.totalBytes)} (${report.totalBytes} B) in ${report.fileCount} files`,
    `slow 4G estimate (1.6 Mbit/s, 150 ms): ${(report.slow4gMs / 1000).toFixed(2)} s`,
  ];
  if (report.budgetMb !== undefined) {
    lines.push(`budget: ${report.budgetMb} MB (${report.budgetBytes} B)`);
  }
  if (report.comparison) {
    const { goodBytes, deltaBytes, deltaPercent } = report.comparison;
    const sign = deltaBytes >= 0 ? '+' : '-';
    const pct = deltaPercent === null ? 'n/a' : `${deltaPercent >= 0 ? '+' : ''}${deltaPercent.toFixed(1)} %`;
    lines.push(`vs --good: ${formatBytes(goodBytes)} (${sign}${formatBytes(Math.abs(deltaBytes))}, ${pct})`);
  }
  lines.push(`largest (${report.largest.length}):`);
  for (const file of report.largest) {
    const enc = file.compressed ? 'br' : 'raw';
    lines.push(`  ${formatBytes(file.bytes)} (${enc})  ${labelFile(file)}`);
  }
  if (report.uncompressed.length) {
    lines.push(`uncompressed (${report.uncompressed.length}):`);
    for (const file of report.uncompressed) lines.push(`  ${formatBytes(file.bytes)}  ${labelFile(file)}`);
  } else {
    lines.push('uncompressed: none');
  }
  if (report.otherScreenSize.length) {
    lines.push(`other screen size (${report.otherScreenSize.length}):`);
    for (const file of report.otherScreenSize) {
      lines.push(`  ${formatBytes(file.bytes)} (${file.otherScreenSize})  ${labelFile(file)}`);
    }
  } else {
    lines.push('other screen size: none');
  }
  if (report.comparison?.addedOrGrown.length) {
    lines.push(`added or grown vs --good (${report.comparison.addedOrGrown.length}):`);
    for (const entry of report.comparison.addedOrGrown.slice(0, SLOW_PHONE_TOP_COUNT)) {
      lines.push(`  +${formatBytes(entry.deltaBytes)}  ${labelFile(entry)}`);
    }
  }
  for (const failure of report.failures) lines.push(`fail: ${failure}`);
  if (!report.failures.length) lines.push('pass');
  return lines;
}
