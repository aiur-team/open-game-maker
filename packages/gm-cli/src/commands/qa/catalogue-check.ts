import { homedir } from 'node:os';
import { join } from 'node:path';
import { EXIT, qaAppOrigin, UsageError, type GmCommand } from '../../command.js';
import { qaAppCookie } from '../../qa-app-routes.js';
import { CatalogueBrowseHttpError, checkCatalogueBrowse } from '../../qa-catalogue-browse.js';
import {
  catalogueAudioMedia,
  auditedAudioSnapshot,
  CatalogueAuditClock,
  catalogueAudioTiles,
  catalogueBrowserInterrupted,
  catalogueIdentity,
  cataloguePageProblem,
  requireCatalogueDeployment,
  requireCatalogueIdentity,
  readAudioSnapshot,
  sampleCatalogueAudio,
  writeAudioSnapshot,
} from '../../qa-catalogue-check.js';
import { webDeploymentSha } from '../../qa-deployment.js';
import { matchesConfiguredOrigin } from '../../qa-games-cache.js';
import { transferLine, watchTransfer } from '../../qa-transfer.js';
import { readEnvFile } from '../publish/index.js';

const kinds = [
  ['Sprites', 'sprite'],
  ['Models', 'model'],
  ['Animations', 'animation'],
  ['Maps', 'map'],
  ['Effects', 'effect'],
  ['Music', 'music'],
  ['SFX', 'sfx'],
  ['Voices', 'voice'],
  ['UI', 'ui-kit'],
] as const;

class AuditIncomplete extends Error {}
class AuditTimeLimit extends Error {}

function needsRetry(status: number): boolean {
  return [401, 403, 429].includes(status) || status >= 500;
}

export const command: GmCommand = {
  name: 'qa catalogue-check',
  summary: 'check phone catalogue browsing, asset listings and audio playback',
  usage: '[--app <app origin>] [--browse-only] [--full]',
  flags: {
    app: { type: 'string', help: 'the QA app origin (default: the tailnet preview)' },
    'browse-only': { type: 'boolean', help: 'run only the signed-in owner phone browse check' },
    full: { type: 'boolean', help: 'play every audio asset with no time limit (weekly); default: a 5 min sample' },
  },
  async run(ctx, args, flags) {
    if (args.length) throw new UsageError('unexpected argument', 'gm help qa catalogue-check');
    const envDir = ctx.env?.OGM_ENV_DIR || join(ctx.home ?? homedir(), '.config', 'ogm', 'env');
    const configured = qaAppOrigin({ ...ctx.env, OGM_ENV_DIR: envDir });
    const requested = typeof flags.app === 'string' ? flags.app : configured;
    if (!matchesConfiguredOrigin(requested, configured))
      throw new UsageError('--app must match the QA app origin (the tailnet preview)', 'gm help qa catalogue-check');
    const app = new URL(requested).origin;
    const clock = new CatalogueAuditClock(flags.full === true);
    const browseOnly = flags['browse-only'] === true;
    const owner = readEnvFile(join(envDir, 'qa-health-owner.env'));
    let ownerProblem: string | undefined;
    if (
      !owner.OGM_QA_SESSION_COOKIE_NAME ||
      !owner.OGM_QA_SESSION_COOKIE ||
      (owner.OGM_QA_SESSION_EXPIRES && !(Date.parse(owner.OGM_QA_SESSION_EXPIRES) > Date.now()))
    )
      ownerProblem = 'QA owner session missing or expired (qa-health-owner.env)';
    if (browseOnly && ownerProblem) {
      ctx.err(`qa catalogue-check: ${ownerProblem}; retry required`);
      return EXIT.timeout;
    }
    const qa = browseOnly ? owner : readEnvFile(join(envDir, 'qa.env'));
    if (!qa.OGM_QA_SESSION_COOKIE_NAME || !qa.OGM_QA_SESSION_COOKIE) {
      ctx.err('qa catalogue-check: QA session missing');
      return EXIT.timeout;
    }
    let deployment: string;
    let catalogue: Awaited<ReturnType<typeof catalogueIdentity>>;
    const cookie = `${qa.OGM_QA_SESSION_COOKIE_NAME}=${qa.OGM_QA_SESSION_COOKIE}`;
    try {
      [deployment, catalogue] = await Promise.all([webDeploymentSha(app), catalogueIdentity(app, cookie)]);
    } catch {
      ctx.err('qa catalogue-check: deployment identity unavailable');
      return EXIT.timeout;
    }
    if (!browseOnly && !ownerProblem) {
      const ownerCookie = `${owner.OGM_QA_SESSION_COOKIE_NAME}=${owner.OGM_QA_SESSION_COOKIE}`;
      try {
        await requireCatalogueIdentity(app, ownerCookie, catalogue);
      } catch {
        ownerProblem = 'deployment identity unavailable with the QA owner session';
      }
    }
    const requireSameDeployment = async () => {
      try {
        await Promise.all([
          requireCatalogueDeployment(app, deployment),
          requireCatalogueIdentity(app, cookie, catalogue),
        ]);
      } catch {
        throw new AuditIncomplete('deployment changed or its identity is unavailable');
      }
    };
    const browser = await import('@ogm/gm-verify').then((verify) => verify.launchWebkit()).catch(() => undefined);
    if (!browser) {
      ctx.err('qa catalogue-check: browser could not start');
      return EXIT.timeout;
    }
    const failures: string[] = [];
    const qaRoot = ctx.env?.OGM_QA_ROOT || join(ctx.home ?? homedir(), '.local/state/ogm/qa');
    const previous = await readAudioSnapshot(qaRoot);
    const snapshot = { ...previous };
    try {
      if (!ownerProblem) {
        const ownerContext = await browser.newContext({
          viewport: { width: 390, height: 844 },
          deviceScaleFactor: 2,
          isMobile: true,
          hasTouch: true,
        });
        try {
          await ownerContext.addCookies([
            qaAppCookie(app, owner.OGM_QA_SESSION_COOKIE_NAME!, owner.OGM_QA_SESSION_COOKIE!),
          ]);
          const page = await ownerContext.newPage();
          ctx.out('Phone catalogue browse: checking Visual / Low poly / SIDEKICK Goblin Fighters');
          try {
            const { before, after, models, missingCovers } = await checkCatalogueBrowse(page, app);
            await requireSameDeployment();
            const evidence = `${before} → ${after} assets, ${models} model images, web ${deployment}, API ${catalogue.version}, catalogue ${catalogue.generation}`;
            if (missingCovers.length) {
              failures.push('Phone catalogue generated covers');
              ctx.err(`Phone catalogue generated cover routes missing: ${missingCovers.join(', ')} (${evidence})`);
            } else ctx.out(`Phone catalogue browse: ok (${evidence})`);
          } catch (error) {
            if (error instanceof AuditIncomplete) throw error;
            if (!browser.isConnected()) throw new AuditIncomplete('phone catalogue browser interrupted');
            if (error instanceof CatalogueBrowseHttpError && needsRetry(error.status)) {
              ownerProblem = `phone catalogue browse: ${error.message}`;
            } else if (
              catalogueBrowserInterrupted(error, page.isClosed(), true) ||
              (error instanceof Error && catalogueBrowserInterrupted(error.cause, false, true))
            ) {
              ownerProblem = 'phone catalogue browser interrupted';
            } else {
              await requireSameDeployment();
              failures.push('Phone catalogue browse');
              const detail = error instanceof Error ? error.message : 'unknown error';
              ctx.err(
                `Phone catalogue browse: ${
                  detail
                    .replaceAll(owner.OGM_QA_SESSION_COOKIE!, '<redacted>')
                    .replace(/https?:\/\/[^\s)]+/g, '<app>')
                    .split('\n')[0]
                }`,
              );
            }
          }
        } finally {
          await ownerContext.close();
        }
      }
      if (browseOnly) {
        if (ownerProblem) throw new AuditIncomplete(ownerProblem);
        return failures.length ? EXIT.failed : EXIT.ok;
      }
      const context = await browser.newContext({
        viewport: { width: 390, height: 844 },
        isMobile: true,
        hasTouch: true,
      });
      await context.addCookies([qaAppCookie(app, qa.OGM_QA_SESSION_COOKIE_NAME, qa.OGM_QA_SESSION_COOKIE)]);
      const readTransfer = watchTransfer(context);
      const page = await context.newPage();
      let pageCrashed = false;
      page.on('crash', () => void (pageCrashed = true));
      const media = new Map<string, string>();
      page.on('response', (response) => {
        const path = new URL(response.url()).pathname;
        if (path.includes('/media/')) media.set(path, String(response.status()));
      });
      page.on('requestfailed', (request) => {
        const path = new URL(request.url()).pathname;
        if (path.includes('/media/')) media.set(path, `failed (${request.failure()?.errorText ?? 'unknown'})`);
      });
      for (const [kind, filter] of kinds) {
        await requireSameDeployment();
        ctx.out(`${kind}: loading`);
        const failuresBeforeKind = failures.length;
        let stage = 'reading the catalogue';
        try {
          const params = new URLSearchParams({ use: 'all', limit: '100', kind: filter });
          const response = await context.request.get(`${app}/api/catalog/assets?${params}`, { timeout: 60_000 });
          if (!response.ok()) {
            if (needsRetry(response.status()))
              throw new AuditIncomplete(`catalogue request returned ${response.status()}`);
            throw new Error(`catalogue request returned ${response.status()}`);
          }
          const body: unknown = await response.json();
          const problem = cataloguePageProblem(body, filter);
          if (problem) throw new Error(problem);
          if (['Music', 'SFX', 'Voices'].includes(kind)) {
            stage = 'enumerating audio pages';
            let pageNumber = 1;
            const allTiles = await catalogueAudioTiles(body, filter, async (cursor) => {
              ctx.out(`${kind}: loading page ${++pageNumber}`);
              if (pageNumber % 10 === 0) await requireSameDeployment();
              if (clock.expired(kind)) throw new AuditTimeLimit();
              const params = new URLSearchParams({ use: 'all', limit: '100', kind: filter, cursor });
              const next = await context.request.get(`${app}/api/catalog/assets?${params}`, { timeout: 60_000 });
              if (!next.ok()) {
                if (needsRetry(next.status())) throw new AuditIncomplete(`catalogue request returned ${next.status()}`);
                throw new Error(`catalogue request returned ${next.status()}`);
              }
              return next.json() as Promise<unknown>;
            });
            const tiles = clock.full ? allTiles : sampleCatalogueAudio(allTiles, previous[filter]);
            const passed = new Set<string>();
            // Every detail screen asks for the same alternatives page. Reuse the verified response for that unfiltered
            // first page (a collection's pack page still goes to the API) so the audit does not repeat it per tile.
            const isListing = (url: URL) =>
              url.origin === new URL(app).origin && url.pathname === '/api/catalog/assets';
            await page.route(isListing, async (route) => {
              const url = new URL(route.request().url());
              if (
                url.origin === new URL(app).origin &&
                url.searchParams.get('kind') === filter &&
                [...url.searchParams.keys()].every((key) => ['use', 'limit', 'kind'].includes(key))
              )
                await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
              else await route.continue();
            });
            try {
              for (const [position, audio] of tiles.entries()) {
                if (clock.expired(`${kind} ${position + 1}-${tiles.length} of ${tiles.length}`)) break;
                if (position % 100 === 0) await requireSameDeployment();
                ctx.out(`${kind}: checking ${position + 1} of ${tiles.length}`);
                try {
                  stage = `opening audio ${position + 1} of ${tiles.length}`;
                  if (audio.noPreview) throw new Error(`${audio.id} has no audio preview (catalogue data)`);
                  const encoded = encodeURIComponent(audio.id);
                  const [detail] = await Promise.all([
                    page.waitForResponse(
                      (response) => {
                        const url = new URL(response.url());
                        return url.origin === new URL(app).origin && url.pathname === `/api/catalog/assets/${encoded}`;
                      },
                      { timeout: 60_000 },
                    ),
                    page.goto(`${app}/all/catalogue/asset/${encoded}`, { timeout: 60_000 }),
                  ]);
                  if (!detail.ok()) {
                    if (needsRetry(detail.status())) {
                      const body: unknown = await detail.json().catch(() => undefined);
                      const code =
                        body && typeof body === 'object' && 'error' in body && body.error === 'catalog_unavailable'
                          ? 'catalogue index unavailable'
                          : 'cause not reported by API';
                      throw new AuditIncomplete(`asset request for ${audio.id} returned ${detail.status()}: ${code}`);
                    }
                    throw new Error(`asset request returned ${detail.status()}`);
                  }
                  const asset: unknown = await detail.json();
                  if (!asset || typeof asset !== 'object' || !('id' in asset) || asset.id !== audio.id)
                    throw new Error('asset detail does not match the selected tile');
                  stage = `loading audio ${position + 1} of ${tiles.length}`;
                  await page
                    .locator('.ogm-audio-track strong')
                    .first()
                    .filter({ hasText: audio.collection ? /\S/ : audio.title })
                    .waitFor({ timeout: 60_000 });
                  const play = page.getByRole('button', { name: 'Play', exact: true });
                  await play.waitFor({ state: 'visible', timeout: 60_000 });
                  // Play stays disabled until the track is fetched and decoded; a fresh page load is still decoding here.
                  const enabled = await page
                    .getByRole('button', { name: 'Play', exact: true, disabled: false })
                    .waitFor({ timeout: 60_000 })
                    .then(
                      () => true,
                      () => false,
                    );
                  if (!enabled)
                    throw new Error(`Play is disabled for ${audio.id}: ${catalogueAudioMedia(media, audio.id)}`);
                  stage = `starting audio ${position + 1} of ${tiles.length}`;
                  await play.click({ timeout: 60_000 });
                  await page.getByRole('button', { name: 'Pause', exact: true }).waitFor({ timeout: 60_000 });
                  await page.waitForFunction(
                    () => {
                      const scrub = document.querySelector<HTMLInputElement>('.ogm-audio-track input[type="range"]');
                      return scrub !== null && Number(scrub.value) > 0;
                    },
                    undefined,
                    { timeout: 10_000 },
                  );
                  passed.add(audio.id);
                } catch (error) {
                  if (error instanceof AuditIncomplete) throw error;
                  if (pageCrashed || catalogueBrowserInterrupted(error, page.isClosed(), browser.isConnected()))
                    throw new AuditIncomplete('browser interrupted');
                  failures.push(`${kind}: ${audio.id}`);
                  const detail =
                    error instanceof Error ? error.message.replace(/https?:\/\/[^\s)]+/g, '<app>') : 'unknown error';
                  ctx.err(`${kind}: ${stage} failed: ${detail.split('\n').slice(0, 5).join(' ').slice(0, 500)}`);
                }
              }
            } finally {
              await page.unroute(isListing);
            }
            snapshot[filter] = auditedAudioSnapshot(allTiles, tiles, passed, previous[filter]);
          }
          ctx.out(`${kind}: ${failures.length === failuresBeforeKind ? 'ok' : 'completed with failures'}`);
        } catch (error) {
          if (error instanceof AuditIncomplete) throw error;
          if (error instanceof AuditTimeLimit) continue;
          if (pageCrashed || catalogueBrowserInterrupted(error, page.isClosed(), browser.isConnected()))
            throw new AuditIncomplete('browser interrupted');
          failures.push(kind);
          const detail =
            error instanceof Error ? error.message.replace(/https?:\/\/[^\s)]+/g, '<app>') : 'unknown error';
          ctx.err(`${kind}: ${stage} failed: ${detail.split('\n').slice(0, 5).join(' ').slice(0, 500)}`);
        }
      }
      await requireSameDeployment();
      ctx.out(`audited web ${deployment}; API ${catalogue.version}; catalogue ${catalogue.generation}`);
      ctx.out(transferLine(await readTransfer()));
      ctx.out(clock.report());
      await context.close();
      if (ownerProblem && !failures.length) throw new AuditIncomplete(ownerProblem);
    } catch (error) {
      if (error instanceof AuditIncomplete) {
        ctx.err(`qa catalogue-check: ${error.message}; retry required`);
        return EXIT.timeout;
      }
      ctx.err('qa catalogue-check: audit infrastructure failed; retry required');
      return EXIT.timeout;
    } finally {
      await browser.close().catch(() => undefined);
    }
    await writeAudioSnapshot(qaRoot, snapshot);
    return failures.length ? EXIT.failed : EXIT.ok;
  },
};
