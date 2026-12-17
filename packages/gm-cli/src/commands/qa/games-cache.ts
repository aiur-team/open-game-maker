import { homedir } from 'node:os';
import { join } from 'node:path';

import { EXIT, qaAppOrigin, UsageError, type GmCommand } from '../../command.js';
import { printJson } from '../../context.js';
import { withGamesCacheBrowser } from '../../qa.js';
import { operatorArtifactRead } from '../../qa-artifact-access.js';
import {
  buildGamesCacheReport,
  buildAfterPublishReport,
  buildGameLoadReport,
  matchesConfiguredOrigin,
  type BuildCacheEntry,
  type CacheRun,
  type GameLoadSample,
  type ResourceSample,
} from '../../qa-games-cache.js';
import { readEnvFile } from '../publish/index.js';

type ImageProbe = { url: string } | null;
type MeasuredCacheEntry = BuildCacheEntry & { originalFile?: string };
type NetworkSample = {
  url: string;
  status: number;
  cacheControl: string | null;
  fromCache: boolean;
  transferSize: number;
  duration: number;
  method: string;
  finished: boolean;
};

export const command: GmCommand = {
  name: 'qa games-cache',
  summary: 'measure the games-list art and the game itself on a same-session second load',
  usage: '[--origin <app origin>] [--game <slug>] [--after-publish <buildId>] [--json]',
  example: 'qa games-cache --origin https://app.example.com --game blobs --json',
  flags: {
    origin: { type: 'string', help: 'app origin (default: the QA origin, the tailnet preview)' },
    game: { type: 'string', default: 'blobs', help: 'game slug to measure (default: blobs)' },
    'after-publish': { type: 'string', help: 'compare this published build with the previous build' },
  },
  async run(ctx, args, flags) {
    if (args.length) throw new UsageError(`unexpected argument ${args[0]}`, 'gm help qa games-cache');
    const envDir = ctx.env?.OGM_ENV_DIR || join(ctx.home ?? homedir(), '.config', 'ogm', 'env');
    const api = readEnvFile(join(envDir, 'api.env'));
    const configuredOrigin = qaAppOrigin({ ...ctx.env, OGM_ENV_DIR: envDir });
    const origin = (flags.origin as string | undefined)?.replace(/\/$/u, '') ?? configuredOrigin;
    const game = flags.game as string;
    if (!origin)
      throw new UsageError(
        'provide --origin or configure OGM_APP_ORIGIN',
        'gm qa games-cache --origin https://app.example.com',
      );
    let parsed: URL;
    try {
      parsed = new URL(origin);
    } catch {
      throw new UsageError('--origin must be an HTTP(S) URL', 'gm help qa games-cache');
    }
    if (!['http:', 'https:'].includes(parsed.protocol))
      throw new UsageError('--origin must be an HTTP(S) URL', 'gm help qa games-cache');
    if (parsed.pathname !== '/' || parsed.search || parsed.hash || parsed.username || parsed.password)
      throw new UsageError('--origin must be an origin without a path or credentials', 'gm help qa games-cache');
    if (!matchesConfiguredOrigin(origin, configuredOrigin))
      throw new UsageError(
        '--origin must match the QA app origin (the tailnet preview) to protect the QA session',
        'gm help qa games-cache',
      );

    const qa = readEnvFile(join(envDir, 'qa.env'));
    if (!(qa.OGM_QA_SESSION_COOKIE_NAME && qa.OGM_QA_SESSION_COOKIE)) {
      ctx.err(`qa games-cache: missing the QA session in ${envDir}/qa.env; run ops/bin/ogm-qa-session on the QA host`);
      return EXIT.failed;
    }
    if (qa.OGM_QA_SESSION_EXPIRES && Date.parse(qa.OGM_QA_SESSION_EXPIRES) <= Date.now()) {
      ctx.err('qa games-cache: the QA session expired; run ops/bin/ogm-qa-session');
      return EXIT.failed;
    }

    const report = await withGamesCacheBrowser(ctx, async (browser) => {
      const context = await browser.newContext({
        viewport: { width: 390, height: 844 },
        deviceScaleFactor: 3,
        isMobile: true,
        hasTouch: true,
      });
      try {
        const page = await context.newPage();
        const cdp = await context.newCDPSession(page);
        await cdp.send('Network.enable');
        await context.addCookies([
          {
            name: qa.OGM_QA_SESSION_COOKIE_NAME!,
            value: qa.OGM_QA_SESSION_COOKIE!,
            url: parsed.origin,
          },
        ]);
        const started = new Map<string, { url: string; timestamp: number; method: string }>();
        const networkByRequest = new Map<string, NetworkSample>();
        const networkByUrl = new Map<string, NetworkSample[]>();
        const cacheServed = new Set<string>();
        cdp.on(
          'Network.requestWillBeSent',
          (event: { requestId: string; timestamp: number; request: { url: string; method: string } }) => {
            started.set(event.requestId, {
              url: event.request.url,
              timestamp: event.timestamp,
              method: event.request.method,
            });
          },
        );
        cdp.on('Network.requestServedFromCache', (event: { requestId: string }) => cacheServed.add(event.requestId));
        cdp.on(
          'Network.responseReceived',
          (event: {
            requestId: string;
            timestamp: number;
            response: {
              url: string;
              status: number;
              headers: Record<string, string>;
              fromDiskCache?: boolean;
              fromServiceWorker?: boolean;
            };
          }) => {
            const start = started.get(event.requestId);
            const cacheControl = Object.entries(event.response.headers).find(
              ([name]) => name.toLowerCase() === 'cache-control',
            )?.[1];
            const value: NetworkSample = {
              url: event.response.url,
              status: event.response.status,
              cacheControl: typeof cacheControl === 'string' ? cacheControl : null,
              fromCache: Boolean(
                event.response.fromDiskCache || event.response.fromServiceWorker || cacheServed.has(event.requestId),
              ),
              transferSize: 0,
              duration: start ? (event.timestamp - start.timestamp) * 1000 : 0,
              method: start?.method ?? '',
              finished: false,
            };
            networkByRequest.set(event.requestId, value);
            const samples = networkByUrl.get(value.url) ?? [];
            samples.push(value);
            networkByUrl.set(value.url, samples);
          },
        );
        cdp.on(
          'Network.loadingFinished',
          (event: { requestId: string; timestamp: number; encodedDataLength: number }) => {
            const value = networkByRequest.get(event.requestId);
            const start = started.get(event.requestId);
            if (value) {
              value.transferSize = event.encodedDataLength;
              value.finished = true;
              if (start) value.duration = (event.timestamp - start.timestamp) * 1000;
            }
          },
        );
        const waitForList = async () => {
          const label = new RegExp(game.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&'), 'iu');
          const tile = page.getByRole('button', { name: label }).first();
          await tile.waitFor({ state: 'visible', timeout: 30_000 });
          // The tile can animate continuously; native scrolling does not wait for an actionability-stable box.
          await tile.evaluate((element) => element.scrollIntoView({ block: 'nearest', inline: 'nearest' }));
          await page.waitForFunction(
            (slug) => {
              const target = [...document.querySelectorAll<HTMLElement>('.game-tile')].find((el) =>
                `${el.getAttribute('aria-label') ?? ''} ${el.innerText}`.toLowerCase().includes(slug.toLowerCase()),
              );
              const images = [...(target?.querySelectorAll<HTMLImageElement>('img') ?? [])];
              return images.length >= 2 && images.every((image) => image.complete && image.naturalWidth > 0);
            },
            game,
            { timeout: 30_000 },
          );
          await page.waitForTimeout(500);
          return page.evaluate((slug) => {
            const target = [...document.querySelectorAll<HTMLElement>('.game-tile')].find((el) =>
              `${el.getAttribute('aria-label') ?? ''} ${el.innerText}`.toLowerCase().includes(slug.toLowerCase()),
            );
            const images = [...(target?.querySelectorAll<HTMLImageElement>('img') ?? [])];
            const imageUrl = (className: string) => {
              const image = images.find((candidate) => candidate.className.split(/\s+/u).includes(className));
              return image?.currentSrc || image?.src || null;
            };
            const selected = { logo: imageUrl('game-logo'), thumbnail: imageUrl('game-cover-image') };
            return {
              logo: selected.logo ? { url: selected.logo } : null,
              thumbnail: selected.thumbnail ? { url: selected.thumbnail } : null,
              api: (() => {
                const entry = performance
                  .getEntriesByType('resource')
                  .filter((item) => /\/api\/v1\/games(?:\?|$)/u.test(item.name))
                  .at(-1);
                return entry ? { url: entry.name } : null;
              })(),
            };
          }, game);
        };

        const findGameId = () =>
          page.evaluate(async (slug) => {
            const gamesResponse = await fetch('/api/v1/games');
            if (!gamesResponse.ok) throw new Error(`games list returned HTTP ${gamesResponse.status}`);
            const gamesBody = (await gamesResponse.json()) as { games?: Array<{ id: string; slug: string }> };
            const selected = gamesBody.games?.find((item) => item.slug === slug);
            if (!selected) throw new Error(`game "${slug}" was not found in the games list`);
            return selected.id;
          }, game);
        const openGame = async (gameId: string, buildId?: string) => {
          const opening = new URL(`/g/${encodeURIComponent(gameId)}`, parsed.origin);
          opening.searchParams.set('test', '1');
          if (buildId) opening.searchParams.set('build', buildId);
          await page.goto(opening.href, { waitUntil: 'domcontentloaded', timeout: 60_000 });
          try {
            await page.waitForFunction(
              () => {
                const host = window as unknown as { __ogmHost?: { game?: { bridgeState?: string } } };
                return (
                  host.__ogmHost?.game?.bridgeState === 'ready' && !!document.querySelector('iframe[title="Game"]')
                );
              },
              null,
              { timeout: 60_000 },
            );
            await page.waitForLoadState('networkidle', { timeout: 30_000 });
          } catch {
            throw new Error(`authenticated frame or network measurement unavailable for ${buildId ?? 'the release'}`);
          }
        };
        /** Every response body and header byte the load moved, frames included; cache hits move none. */
        const measureGameLoad = async (gameId: string): Promise<GameLoadSample[]> => {
          const samples: Promise<GameLoadSample | null>[] = [];
          const record = (request: Awaited<ReturnType<typeof page.waitForRequest>>) =>
            samples.push(
              (async () => {
                const response = await request.response();
                if (!response || response.fromServiceWorker()) return null;
                const sizes = await request.sizes();
                const url = new URL(request.url());
                return {
                  url: url.origin + url.pathname,
                  bytes: Math.max(0, sizes.responseBodySize) + Math.max(0, sizes.responseHeadersSize),
                };
              })().catch(() => null),
            );
          page.on('requestfinished', record);
          try {
            await openGame(gameId);
          } finally {
            page.off('requestfinished', record);
          }
          return (await Promise.all(samples)).filter((sample): sample is GameLoadSample => !!sample);
        };

        const afterPublish = flags['after-publish'] as string | undefined;
        if (afterPublish) {
          const gamesOrigin = api.OGM_GAMES_ORIGIN ?? ctx.env?.OGM_GAMES_ORIGIN;
          if (!gamesOrigin) throw new UsageError('configure OGM_GAMES_ORIGIN in api.env', 'check api.env');
          let gamesUrl: URL;
          try {
            gamesUrl = new URL(gamesOrigin);
          } catch {
            throw new UsageError('OGM_GAMES_ORIGIN must be an HTTP(S) URL', 'check api.env');
          }
          if (!['http:', 'https:'].includes(gamesUrl.protocol) || gamesUrl.username || gamesUrl.password)
            throw new UsageError('OGM_GAMES_ORIGIN must be an HTTP(S) URL without credentials', 'check api.env');
          await page.goto(`${origin}/games`, { waitUntil: 'networkidle', timeout: 60_000 });
          const builds = await page.evaluate(async (slug) => {
            const gamesResponse = await fetch('/api/v1/games');
            if (!gamesResponse.ok) throw new Error(`games list returned HTTP ${gamesResponse.status}`);
            const gamesBody = (await gamesResponse.json()) as { games?: Array<{ id: string; slug: string }> };
            const selected = gamesBody.games?.find((item) => item.slug === slug);
            if (!selected) throw new Error(`game "${slug}" was not found in the games list`);
            const buildsResponse = await fetch(`/api/v1/games/${encodeURIComponent(selected.id)}/builds`);
            if (!buildsResponse.ok) throw new Error(`build list returned HTTP ${buildsResponse.status}`);
            const body = (await buildsResponse.json()) as {
              builds?: Array<{ id: string; status: string; artifact: string }>;
            };
            return {
              gameId: selected.id,
              builds: (body.builds ?? []).filter((build) => build.status === 'tested' && build.artifact === 'present'),
            };
          }, game);
          const targetIndex = builds.builds.findIndex((build) => build.id === afterPublish);
          if (targetIndex < 1)
            throw new UsageError(`build ${afterPublish} has no preceding tested build`, 'publish another build first');
          const previousBuildId = builds.builds[targetIndex - 1]!.id;
          const apiPort = api.OGM_API_PORT ?? ctx.env?.OGM_API_PORT;
          const internalToken = api.OGM_INTERNAL_TOKEN ?? ctx.env?.OGM_INTERNAL_TOKEN;
          if (!apiPort || !/^\d+$/u.test(apiPort) || !internalToken)
            throw new UsageError('configure OGM_API_PORT and OGM_INTERNAL_TOKEN in api.env', 'check api.env');
          const buildUrl = (buildId: string) =>
            new URL(`/g/${encodeURIComponent(builds.gameId)}/${encodeURIComponent(buildId)}/`, gamesUrl).href;
          const readFile = (buildId: string, file: string) =>
            operatorArtifactRead({ apiPort, token: internalToken, game, build: buildId, file });
          const readPlan = async (buildId: string): Promise<MeasuredCacheEntry[]> => {
            const base = buildUrl(buildId);
            const url = new URL('assets/cache-plan.json', base);
            const response = await readFile(buildId, 'assets/cache-plan.json');
            const plan = (await response.json()) as {
              entries?: Array<{ sourcePath?: string; url: string; bytes: number; sha256: string }>;
            };
            if (!Array.isArray(plan.entries)) throw new Error(`cache plan for ${buildId} has no entries`);
            return plan.entries.map((entry) => {
              if (
                typeof entry.url !== 'string' ||
                typeof entry.sha256 !== 'string' ||
                !/^[0-9a-f]{64}$/u.test(entry.sha256) ||
                (entry.sourcePath !== undefined && typeof entry.sourcePath !== 'string')
              )
                throw new Error(`cache plan for ${buildId} has an invalid entry`);
              // Games-host rewrites absolute addresses to ./ paths relative to the game document.
              const buildRelative = entry.url.startsWith('./') || entry.url === entry.sourcePath;
              const resolved = new URL(entry.url, buildRelative ? base : url);
              if (
                resolved.origin !== gamesUrl.origin ||
                resolved.username ||
                resolved.password ||
                resolved.search ||
                resolved.hash
              )
                throw new Error(`cache plan for ${buildId} has an unsafe URL`);
              return {
                sourcePath: entry.sourcePath ?? entry.url,
                originalFile: entry.sourcePath,
                url: resolved.toString(),
                bytes: entry.bytes,
                identity: entry.sha256,
              };
            });
          };
          const previous = await readPlan(previousBuildId);
          const current = await readPlan(afterPublish);
          const prefix = (buildId: string) =>
            `/api/v1/artifacts/bytes/${encodeURIComponent(builds.gameId)}/${encodeURIComponent(buildId)}/`;
          const assetPaths = (entry: MeasuredCacheEntry, buildId: string): string[] => {
            const url = new URL(entry.url);
            const scoped = new URL(buildUrl(buildId)).pathname;
            const address = url.pathname.startsWith(scoped)
              ? url.pathname.slice(scoped.length)
              : /^\/a\/[0-9a-f]{64}\.[a-z0-9]{1,12}$/u.test(url.pathname)
                ? url.pathname.slice(1)
                : '';
            if (!address) throw new Error(`cache plan for ${buildId} has an out-of-scope entry`);
            const paths = new Set([address]);
            // Plans also name the original file; the bootstrap requests index.html
            // and games may request that path rather than its shared hash URL.
            if (entry.originalFile && !entry.originalFile.startsWith('/')) {
              const source = new URL(entry.originalFile, buildUrl(buildId));
              if (
                source.origin !== gamesUrl.origin ||
                !source.pathname.startsWith(scoped) ||
                source.search ||
                source.hash
              )
                throw new Error(`cache plan for ${buildId} has an out-of-scope source path`);
              paths.add(source.pathname.slice(scoped.length));
            }
            return [...paths].map((path) =>
              path
                .split('/')
                .map((part) => encodeURIComponent(decodeURIComponent(part)))
                .join('/'),
            );
          };
          const measured = (buildId: string, path: string) =>
            [...networkByUrl.entries()]
              .filter(([url]) => {
                const address = new URL(url);
                return address.origin === parsed.origin && address.pathname === prefix(buildId) + path;
              })
              .flatMap(([, samples]) => samples)
              .filter((sample) => sample.method === 'GET' && sample.finished && [200, 206].includes(sample.status));

          for (const [buildId, entries] of [
            [previousBuildId, previous],
            [afterPublish, current],
          ] as const) {
            await openGame(builds.gameId, buildId);
            if (
              !measured(buildId, 'index.html').length ||
              // The fresh profile downloads the previous build; the new one may rightly need no asset at all.
              (buildId === previousBuildId &&
                !entries.some((entry) => assetPaths(entry, buildId).some((path) => measured(buildId, path).length)))
            )
              throw new Error(`authenticated asset measurements unavailable for build ${buildId}`);
          }
          const urls = new Set(current.map((entry) => entry.url));
          const samples = [...urls].map((url) => {
            const paths = new Set(
              current.filter((entry) => entry.url === url).flatMap((entry) => assetPaths(entry, afterPublish)),
            );
            return {
              url,
              transferSize: [...paths]
                .flatMap((path) => measured(afterPublish, path))
                .reduce((sum, sample) => sum + sample.transferSize, 0),
            };
          });
          const report = buildAfterPublishReport({
            game,
            buildId: afterPublish,
            previousBuildId,
            previous,
            current,
            samples,
          });
          return report;
        }

        await page.goto(`${origin}/games`, { waitUntil: 'networkidle', timeout: 60_000 });
        const first = await waitForList();
        await page.reload({ waitUntil: 'networkidle', timeout: 60_000 });
        const second = await waitForList();
        const sample = (probe: ImageProbe, occurrence: number): ResourceSample | null => {
          if (!probe) return null;
          const response = networkByUrl.get(probe.url)?.[occurrence];
          if (!response) return null;
          return {
            url: probe.url,
            status: response?.status ?? null,
            transferSize: response.transferSize,
            duration: response.duration,
            cacheControl: response?.cacheControl ?? null,
            cache: response.fromCache
              ? 'cache (memory/disk unknown)'
              : response.transferSize === 0
                ? 'unknown'
                : 'network',
          };
        };
        const firstResources = [sample(first.logo, 0), sample(first.thumbnail, 0)].filter(Boolean) as ResourceSample[];
        const resources = [sample(second.logo, 1), sample(second.thumbnail, 1)].filter(Boolean) as ResourceSample[];
        const apiResponse = second.api ? networkByUrl.get(second.api.url)?.at(-1) : undefined;
        const run: CacheRun = {
          game,
          logoUrl: second.logo?.url,
          thumbnailUrl: second.thumbnail?.url,
          resources,
          firstResources,
          api: second.api
            ? { url: second.api.url, status: apiResponse?.status ?? null, duration: apiResponse?.duration ?? 0 }
            : null,
        };
        // The game itself, opened twice in this profile: its files must come from the device the second time.
        const gameId = await findGameId();
        const firstLoad = await measureGameLoad(gameId);
        await page.goto(`${origin}/games`, { waitUntil: 'domcontentloaded', timeout: 60_000 });
        run.gameLoad = buildGameLoadReport(firstLoad, await measureGameLoad(gameId));
        return buildGamesCacheReport(run);
      } finally {
        await context.close();
      }
    });
    if ('totalBytesTransferred' in report) {
      if (ctx.json) printJson(ctx, report);
      else {
        ctx.out(`publish cache: ${report.game} ${report.previousBuildId} -> ${report.buildId}`);
        ctx.out(`game files transferred: ${report.totalBytesTransferred} bytes`);
        for (const file of report.changedFiles) ctx.out(`changed: ${file.path} (${file.bytes} bytes)`);
        for (const file of report.unexpectedChanges)
          ctx.out(`unexpected changed URL: ${file.path} (${file.bytes} bytes)`);
        for (const file of report.unexpectedTransfers) ctx.out(`unexpected transfer: ${file.path} ${file.bytes} bytes`);
      }
      return report.ok ? EXIT.ok : EXIT.failed;
    }
    if (ctx.json) printJson(ctx, report);
    else {
      ctx.out(`second load: ${report.game} at ${report.viewport.width}x${report.viewport.height}`);
      for (const [name, image] of [
        ['logo', report.logo],
        ['thumbnail', report.thumbnail],
      ] as const)
        ctx.out(
          `${name}: ${image ? `HTTP ${image.status ?? 'unknown'}, ${image.transferSize} bytes transferred, ${image.duration.toFixed(1)} ms, Cache-Control ${image.cacheControl ?? 'unavailable'}, ${image.cache}` : 'not found'}`,
        );
      ctx.out(
        `games-list API: ${report.gamesListApi ? `${report.gamesListApi.duration.toFixed(1)} ms (HTTP ${report.gamesListApi.status ?? 'unknown'})` : 'not found'}`,
      );
      const load = report.gameLoad;
      ctx.out(
        load
          ? `game load: first ${load.firstBytes} bytes, second ${load.secondBytes} bytes (${(load.ratio * 100).toFixed(1)}%, limit 5%)`
          : 'game load: not measured',
      );
      for (const file of load?.repeated ?? []) ctx.out(`downloaded again: ${file.url} ${file.bytes} bytes`);
    }
    return report.ok ? EXIT.ok : EXIT.failed;
  },
};
