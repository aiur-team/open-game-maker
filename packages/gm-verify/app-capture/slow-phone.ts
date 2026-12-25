/** `gm qa slow-phone`: opens a local game build cold in the app shell at phone size and lists files before title. */
import { readFileSync, realpathSync, statSync, writeFileSync } from 'node:fs';
import { relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Page, Request } from 'playwright';
import type { DesignDoc } from '@ogm/contracts/browser';

import { captureFile, captureUrlFile } from '../../../apps/web/e2e/support/shell-capture-files';
import { launch } from '../src/browser';
import { pageExceededMemory } from '../src/browser-scope';
import { classifySlowPhoneFile, readBuildAssetInfo, type SlowPhoneFile } from '../src/qa/slow-phone';
import { serveStatic } from '../src/server';
import { buildId, openShell } from './open-shell';

type Plan = {
  dist: string;
  good?: string;
  software: boolean;
};

type Measurement = {
  files: SlowPhoneFile[];
  errors: string[];
};

const GAMES_ORIGIN = 'http://127.0.0.1:10000';
const LOAD_MS = 120_000;
const PHONE_WIDTH = 390;
const PHONE_HEIGHT = 844;
const EMPTY_DESIGN = { schemaVersion: 1, globals: {}, entities: {} } as unknown as DesignDoc;

/** Runs in the app shell before scripts: notifies Node the instant the game loading layer closes. */
function watchLoadingClose(): void {
  if (window !== window.top) return;
  let saw = false;
  let notified = false;
  const check = () => {
    if (notified) return;
    if (document.querySelector('.game-loading-layer:not(.is-done)')) {
      saw = true;
      return;
    }
    if (saw) {
      notified = true;
      (window as unknown as { __ogmSlowPhoneLoadingClosed?: () => void }).__ogmSlowPhoneLoadingClosed?.();
    }
  };
  new MutationObserver(check).observe(document, {
    subtree: true,
    childList: true,
    attributes: true,
    attributeFilter: ['class'],
  });
  check();
}

function extractBuildSuffix(urlString: string): string | null {
  let url: URL;
  try {
    url = new URL(urlString);
  } catch {
    return null;
  }
  const brokerPrefix = `/api/v1/artifacts/bytes/game/${buildId}/`;
  if (url.pathname.includes(brokerPrefix)) {
    return url.pathname.split(brokerPrefix)[1] || 'index.html';
  }
  if (url.origin !== GAMES_ORIGIN) return null;
  if (url.pathname === `/frame-bootstrap/game/${buildId}/index.html`) return null;
  const segments = url.pathname.split('/');
  const buildPath = ['g', 'd', 'p'].includes(segments[1] ?? '') && segments[2] === 'game' && segments[3] === buildId;
  return (buildPath ? segments.slice(segments[1] === 'd' ? 5 : 4).join('/') : url.pathname.slice(1)) || 'index.html';
}

function readOptionalBuildJson(dist: string, name: string): unknown {
  const file = captureFile(dist, name);
  if (!file) return null;
  try {
    return JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
}

async function measureBuild(
  dist: string,
  server: { url: string },
  web: string,
  software: boolean,
): Promise<Measurement> {
  const design = (readOptionalBuildJson(dist, 'design/design.json') ?? EMPTY_DESIGN) as DesignDoc;
  const manifest = (readOptionalBuildJson(dist, 'manifest.json') ?? {}) as { title?: unknown };
  const title = typeof manifest.title === 'string' ? manifest.title : 'Local game';
  const assetInfo = readBuildAssetInfo(dist);
  const realDist = realpathSync(dist);
  const seen = new Map<string, SlowPhoneFile>();
  const pending = new Set<Promise<void>>();
  let closed = false;
  let resolveClosed!: () => void;
  const loadingClosed = new Promise<void>((resolve) => {
    resolveClosed = resolve;
  });
  const markClosed = () => {
    if (closed) return;
    closed = true;
    resolveClosed();
  };

  const recordRequest = (request: Request) => {
    if (closed || request.method() !== 'GET') return;
    const suffix = extractBuildSuffix(request.url());
    if (!suffix) return;
    const file = captureUrlFile(dist, suffix);
    if (!file) return;
    const task = request
      .response()
      .then((response) => {
        if (!response || response.status() < 200 || response.status() >= 300) return;
        const relPath = relative(realDist, file).split(sep).join('/');
        const brFile = relPath.endsWith('.br') ? null : captureFile(dist, `${relPath}.br`);
        const rawBytes = statSync(file).size;
        const compressed = brFile !== null || relPath.endsWith('.br');
        const bytes = brFile ? statSync(brFile).size : rawBytes;
        seen.set(
          relPath,
          classifySlowPhoneFile({ path: relPath, bytes, rawBytes, compressed }, assetInfo.get(relPath)),
        );
      })
      .catch(() => undefined)
      .finally(() => pending.delete(task));
    pending.add(task);
  };

  const browser = await launch(software, true, true, software ? ['--disable-gpu'] : []);
  try {
    const shell = await openShell(browser, {
      game: { dist },
      server,
      web,
      design,
      title,
      width: PHONE_WIDTH,
      height: PHONE_HEIGHT,
      deviceScaleFactor: 1,
      gameConsole: true,
      initScript: watchLoadingClose,
      onPage: async (page: Page) => {
        await page.exposeBinding('__ogmSlowPhoneLoadingClosed', () => markClosed());
        page.on('requestfinished', recordRequest);
      },
    });
    const { context, page, errors } = shell;
    try {
      if (!closed) {
        await Promise.race([
          loadingClosed,
          page
            .waitForFunction(() => document.querySelector('.game-loading-layer:not(.is-done)') === null, null, {
              timeout: LOAD_MS,
            })
            .then(() => undefined),
        ]).catch(() => {
          throw new Error(`the game was still loading after ${LOAD_MS / 1000} s`);
        });
        markClosed();
      }
      if (await page.getByRole('button', { name: 'Try again', exact: true }).isVisible()) {
        throw new Error('the shell gave up loading the game (its load stalled)');
      }
      await Promise.all(pending);
      return { files: [...seen.values()], errors };
    } finally {
      await context.close();
    }
  } catch (error) {
    if (await pageExceededMemory(browser)) throw new Error('page exceeded 4 GB', { cause: error });
    throw error;
  } finally {
    await browser.close();
  }
}

const [outFile, planJson] = process.argv.slice(2);
if (!outFile || !planJson) throw new Error('missing slow-phone arguments');
const plan = JSON.parse(planJson) as Plan;
const web = fileURLToPath(new URL('./web/', import.meta.url));
const server = await serveStatic(web);
try {
  const candidate = await measureBuild(plan.dist, server, web, plan.software);
  const good = plan.good ? await measureBuild(plan.good, server, web, plan.software) : undefined;
  writeFileSync(outFile, JSON.stringify({ candidate, ...(good ? { good } : {}) }, null, 2));
} finally {
  await server.close();
}
