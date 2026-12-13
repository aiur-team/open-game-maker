import { join } from 'node:path';
import { readFile } from 'node:fs/promises';

import { buildPackIndex, packOf } from '@ogm/asset-cards';
import { tierSchema, type Tier } from '@ogm/contracts';

import { EXIT, UsageError, type GmCommand } from '../../command.js';
import { requireAssetsRoot } from '../../context.js';
import { readLock } from '../../lock.js';
import { entrySource } from '../../resolve.js';
import { command as checkAssetsCommand } from '../check/assets.js';
import { buildAudio } from './assets/audio.js';
import { budgetReport, profileBudgetReports, type ProfileBudgetReport } from './assets/budget.js';
import {
  assetCacheDir,
  assetCacheMaxBytes,
  cacheIdentity,
  loadCached,
  saveBuilt,
  sourceDigest,
  trimCache,
} from './assets/cache.js';
import { assertNoSymlinks, executableExists, resolveOutputDir, writeIfChanged } from './assets/files.js';
import { buildFont } from './assets/font.js';
import { buildImage } from './assets/image.js';
import { buildKit } from './assets/kit.js';
import { assembleManifest, writeManifest } from './assets/manifest.js';
import { buildModel } from './assets/model.js';
import { planBuild } from './assets/plan.js';
import type { AssetBudgetReport, BuildFailure, BuildJob, CompletedJob, FreshJobResult } from './assets/types.js';

function parseTiers(value: unknown): Tier[] {
  if (typeof value !== 'string') throw new UsageError('--tier needs a comma-separated list', 'gm build assets');
  const tiers = [
    ...new Set(
      value
        .split(',')
        .map((tier) => tier.trim())
        .filter(Boolean),
    ),
  ];
  if (tiers.length === 0 || tiers.some((tier) => !tierSchema.safeParse(tier).success)) {
    throw new UsageError('--tier must contain desktop, mobile, low, or mini', 'gm build assets --tier mini');
  }
  if (tiers.includes('mini') && tiers.length > 1) {
    throw new UsageError('build the mini tier separately for its sprite sheet format', 'gm build assets --tier mini');
  }
  return tiers as Tier[];
}

function parseBudget(value: unknown, tiers: Tier[]): Tier {
  if (value === undefined) return tiers.includes('mobile') ? 'mobile' : tiers[0]!;
  const parsed = tierSchema.safeParse(value);
  if (!parsed.success)
    throw new UsageError('--budget must be desktop, mobile, low, or mini', 'gm build assets --budget mobile');
  if (!tiers.includes(parsed.data)) {
    throw new UsageError(`--budget ${parsed.data} is not in --tier`, `gm build assets --tier ${parsed.data}`);
  }
  return parsed.data;
}

async function buildFresh(job: BuildJob, log: (line: string) => void): Promise<FreshJobResult> {
  if (job.kind === 'kit') return buildKit(job);
  if (job.kind === 'model') return buildModel(job);
  if (job.kind === 'image') return buildImage(job);
  if (job.kind === 'audio') return buildAudio(job, log);
  return buildFont(job);
}

function legacyViolations(report: AssetBudgetReport) {
  return report.exceeded.filter((item) => report.phase !== 'boot' || item.metric !== 'bytes');
}

function printReports(
  ctx: Parameters<GmCommand['run']>[0],
  reports: AssetBudgetReport[],
  profiles: ProfileBudgetReport[],
  budgetTier: Tier,
): void {
  if (reports.length > 0) ctx.out('tier  bytes  files  tris  gpuTexMB  maxTexture');
  for (const report of reports) {
    ctx.out(
      `${report.tier} ${report.phase ?? 'boot'}  ${report.bytes}  ${report.files}  ${report.tris}  ${report.gpuTexMB.toFixed(2)}  ${report.maxTexture}`,
    );
    for (const item of report.tier === budgetTier ? legacyViolations(report) : []) {
      const setting = report.setting ? ` (set ${report.setting})` : '';
      ctx.err(
        `${report.tier} budget exceeded: ${report.phase ?? 'boot'} ${item.metric} ${item.value} > ${item.limit}${setting}`,
      );
    }
  }
  ctx.out('profile  tier  bundleBytes  bootBytes');
  for (const report of profiles) {
    ctx.out(`${report.profile}  ${report.tier}  ${report.bundleBytes}  ${report.bootBytes}`);
    if (report.tier !== budgetTier) continue;
    for (const item of report.exceeded) {
      const largest = item.largestFiles
        .map((file) => `${file.path}${file.ids?.length ? ` [${file.ids.join(', ')}]` : ''} (${file.bytes} bytes)`)
        .join(', ');
      ctx.err(
        `${report.tier} budget exceeded: ${report.profile} ${item.metric} ${item.value} bytes (budget ${item.limit}, ${item.status}). Largest files: ${largest}`,
      );
    }
  }
}

async function runAssetCheck(ctx: Parameters<GmCommand['run']>[0]): Promise<number> {
  const output: string[] = [];
  const errors: string[] = [];
  const code = await checkAssetsCommand.run(
    { ...ctx, out: (line) => output.push(line), err: (line) => errors.push(line) },
    [],
    { publish: false, skipFiles: true },
  );
  if (code !== EXIT.ok) {
    output.forEach(ctx.out);
    errors.forEach(ctx.err);
  }
  return code;
}

function reportBuildFailures(
  ctx: Parameters<GmCommand['run']>[0],
  payload: {
    tiers: Tier[];
    failures: BuildFailure[];
    strict: boolean;
    cacheHits?: number;
    cacheMisses?: number;
  },
): void {
  if (ctx.json) ctx.out(JSON.stringify(payload));
  else payload.failures.forEach((failure) => ctx.err(`${failure.id}: ${failure.message}`));
  ctx.emit('assets.build', payload);
}

export const command: GmCommand = {
  name: 'build assets',
  summary: 'build tiered, content-hashed game assets and enforce budgets',
  usage: '[--tier desktop,mobile,low|mini] [--budget <tier>] [--out public/a] [--lod] [--ktx2] [--no-cache] [--strict]',
  example: 'build assets --tier desktop,mobile,low --budget mobile --json',
  flags: {
    tier: { type: 'string', default: 'desktop,mobile,low', help: 'comma-separated output tiers' },
    budget: {
      type: 'string',
      help: 'tier whose limits determine the exit code (mobile or first built tier by default)',
    },
    out: { type: 'string', default: 'public/a', help: 'generated asset file directory inside the game repo' },
    lod: {
      type: 'boolean',
      default: false,
      help: 'also write a LOD1 (a quarter of the triangles) per tier for unrigged models of 1,000+ triangles',
    },
    ktx2: { type: 'boolean', default: false, help: 'encode KTX2 textures when the external tool is available' },
    'no-cache': { type: 'boolean', default: false, help: 'ignore and do not update the asset cache' },
    strict: { type: 'boolean', default: false, help: 'stop at the first asset failure' },
  },
  async run(ctx, args, flags) {
    if (args.length > 0) throw new UsageError('build assets takes no positional arguments', 'gm build assets --help');
    if (flags.ktx2 === true) {
      if (!(await executableExists('toktx'))) {
        throw new UsageError('toktx not found', 'gm build assets without --ktx2');
      }
      throw new UsageError('KTX2 encoding is not available in V1', 'gm build assets without --ktx2');
    }
    const tiers = parseTiers(flags.tier);
    const budgetTier = parseBudget(flags.budget, tiers);
    const outDir = resolveOutputDir(ctx.cwd, flags.out as string);
    const manifestDir = resolveOutputDir(ctx.cwd, 'public/assets');
    const strict = flags.strict === true;
    const useCache = flags['no-cache'] !== true;

    await assertNoSymlinks(ctx.cwd, join(ctx.cwd, 'assets.lock.json'));
    let lock;
    try {
      lock = await readLock(ctx.cwd);
    } catch {
      return runAssetCheck(ctx);
    }
    if (!lock) throw new UsageError('assets.lock.json not found', 'gm assets use <id>');
    await assertNoSymlinks(ctx.cwd, outDir);
    await assertNoSymlinks(ctx.cwd, manifestDir);
    await assertNoSymlinks(ctx.cwd, join(ctx.cwd, '.gm/cache/assets'));
    for (const entry of lock.assets) {
      if (entrySource(entry) === 'vendored') await assertNoSymlinks(ctx.cwd, join(ctx.cwd, entry.path));
    }

    const checkCode = await runAssetCheck(ctx);
    if (checkCode !== EXIT.ok) return checkCode;

    const libraryPacks = lock.assets
      .filter((entry) => entrySource(entry) === 'library')
      .map((entry) => packOf(entry.id) ?? '');
    const collections = libraryPacks.length
      ? (await buildPackIndex(requireAssetsRoot(ctx), libraryPacks)).collections
      : {};
    const env = ctx.env ?? {};
    const cacheDir = useCache ? await assetCacheDir(ctx.cwd, env, ctx.home) : null;
    const planned = await planBuild(
      lock,
      tiers,
      cacheDir,
      { cwd: ctx.cwd, assetsRoot: ctx.assetsRoot, blobRoot: ctx.blobRoot, collections },
      { lod: flags.lod === true },
    );
    const failures: BuildFailure[] = [...planned.failures];
    if (strict && failures.length > 0) {
      reportBuildFailures(ctx, { tiers, failures: failures.slice(0, 1), strict });
      return EXIT.failed;
    }

    const results: CompletedJob[] = [];
    let cacheHits = 0;
    let cacheMisses = 0;
    for (const job of planned.jobs) {
      try {
        const identity = await cacheIdentity(job);
        const cached = cacheDir ? await loadCached(identity, cacheDir, ctx.cwd, outDir) : null;
        if (cached) {
          if ((await sourceDigest(job, true)) !== identity.sourceHash)
            throw new Error('source changed during build; retry');
          results.push({ job, result: cached });
          cacheHits += 1;
        } else {
          const built = await buildFresh(job, ctx.err);
          if ((await sourceDigest(job, true)) !== identity.sourceHash)
            throw new Error('source changed during build; retry');
          results.push({ job, result: await saveBuilt(identity, cacheDir, ctx.cwd, outDir, built, ctx.err) });
          cacheMisses += 1;
        }
      } catch (error) {
        const failure = {
          id: job.items.map((item) => item.entry.id).join(','),
          message: error instanceof Error ? error.message : String(error),
        };
        failures.push(failure);
        if (strict) break;
      }
    }

    if (cacheDir) {
      try {
        await trimCache(cacheDir, assetCacheMaxBytes(env));
      } catch (error) {
        ctx.err(`asset cache trim skipped: ${error instanceof Error ? error.message : String(error)}`);
      }
    }

    if (failures.length > 0) {
      reportBuildFailures(ctx, { tiers, failures, strict, cacheHits, cacheMisses });
      return EXIT.failed;
    }

    const { manifest, cachePlan, details } = assembleManifest(
      tiers,
      results,
      planned.jobs.flatMap((job) => job.items.map((item) => item.entry.id)),
    );
    let lazyBudgets: Record<string, { mobile?: number; desktop?: number }> = {};
    try {
      const game = JSON.parse(await readFile(join(ctx.cwd, 'gm.manifest.json'), 'utf8')) as {
        assetBudgets?: { lazy?: typeof lazyBudgets };
      };
      lazyBudgets = game.assetBudgets?.lazy ?? {};
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    }
    const phases = [
      'boot',
      ...new Set(
        Object.values(manifest.assets)
          .map((asset) => asset.phase ?? 'boot')
          .filter((phase) => phase !== 'boot'),
      ),
    ];
    const reports = tiers
      .filter((tier) => tier !== 'mini')
      .flatMap((tier) =>
        phases.map((phase) => {
          const group = phase.slice('lazy:'.length);
          const groupKey = lazyBudgets[group] ? group : group.split('-')[0]!;
          const configured = lazyBudgets[groupKey];
          const groupEntries = cachePlan.entries.filter((entry) =>
            entry.ids?.some((id) => manifest.assets[id]?.phase === phase),
          );
          const streamOnly =
            groupEntries.some((entry) => entry.phase === 'stream') &&
            !groupEntries.some((entry) => entry.phase === 'ready');
          const ceiling = streamOnly ? (tier === 'desktop' ? 64 : 32) : tier === 'desktop' ? 4 : 1.5;
          const defaultLimit = tier === 'desktop' ? 4 : 1.5;
          const limit =
            phase === 'boot'
              ? undefined
              : (configured?.[tier === 'desktop' ? 'desktop' : 'mobile'] ?? defaultLimit * 1024 * 1024);
          if (limit !== undefined && (!Number.isFinite(limit) || limit < 0 || limit > ceiling * 1024 * 1024))
            throw new Error(
              `Invalid gm.manifest.json assetBudgets.lazy.${group} ${tier} budget (maximum ${ceiling} MiB)`,
            );
          const report = budgetReport(manifest, details, tier, phase, limit, cachePlan);
          if (phase === 'boot') return report;
          const settingTier = tier === 'desktop' ? 'desktop' : 'mobile';
          return { ...report, setting: `gm.manifest.json assetBudgets.lazy.${groupKey}.${settingTier}` };
        }),
      );
    const profileReports = profileBudgetReports(cachePlan);
    await writeIfChanged(join(manifestDir, 'budget.json'), `${JSON.stringify(reports, null, 2)}\n`, ctx.cwd);
    await writeIfChanged(
      join(manifestDir, 'budget-report.json'),
      `${JSON.stringify(profileReports, null, 2)}\n`,
      ctx.cwd,
    );
    await writeManifest(ctx.cwd, manifestDir, manifest, cachePlan);
    const selected = reports.filter((report) => report.tier === budgetTier);
    const payload = {
      tiers,
      files: Object.keys(manifest.files).length,
      assets: Object.keys(manifest.assets).length,
      reports,
      profileReports,
      cacheHits,
      cacheMisses,
    };
    ctx.emit('assets.build', payload);
    if (ctx.json)
      ctx.out(JSON.stringify({ manifest, reports, profileReports, cache: { hits: cacheHits, misses: cacheMisses } }));
    else printReports(ctx, reports, profileReports, budgetTier);
    const profileFailed = profileReports.some(
      (report) => report.tier === budgetTier && report.exceeded.some((item) => item.status === 'fail'),
    );
    return profileFailed || selected.some((report) => legacyViolations(report).length > 0) ? EXIT.failed : EXIT.ok;
  },
};
