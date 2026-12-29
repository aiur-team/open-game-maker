/**
 * `gm qa slow-phone`: opens a local game build cold in the app shell at phone size and lists the files that arrive before
 * the title, then opens it again with each kind of file held back to see whether the title waits for it.
 */
import { readFileSync, realpathSync, statSync, writeFileSync } from 'node:fs';
import { relative, sep } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import type { Page, Request } from 'playwright';
import type { DesignDoc } from '@ogm/contracts/browser';

import { captureFile, captureUrlFile } from '../../../apps/web/e2e/support/shell-capture-files';
import { launch } from '../src/browser';
import { pageExceededMemory } from '../src/browser-scope';
import {
  classifySlowPhoneFile,
  HELD_KINDS,
  HOLD_EXTRA_MS,
  heldKind,
  judgeHold,
  readBuildAssetInfo,
  type BuildAssetMeta,
  type HeldKind,
  type HoldResult,
  type SlowPhoneFile,
} from '../src/qa/slow-phone';
import { serveStatic } from '../src/server';
import { tapTarget, waitForGameShown } from './game-shown';
import { buildId, openShell } from './open-shell';

type Plan = {
  dist: string;
  good?: string;
  software: boolean;
};

type Shell = { server: { url: string }; web: string; software: boolean };
type Hold = { kind: HeldKind; ms: number };
type Kinds = Map<HeldKind, { firstMs: number; files: Set<string> }>;
/** `openMs` is absent when the title did not open before the hold ended. */
type Load = { files: SlowPhoneFile[]; errors: string[]; requested: Kinds; openMs?: number };

const GAMES_ORIGIN = 'http://127.0.0.1:10000';
const LOAD_MS = 120_000;
/** As long as playtest waits for a tap. */
const TAP_MS = 45_000;
/** Requests this soon after the title opens still count as asked for, so a request near that moment gives one answer. */
const SETTLE_MS = 2_000;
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

type Build = {
  dist: string;
  design: DesignDoc;
  title: string;
  /** The first tap of the game's first mode, such as `Play`. */
  firstTap?: string;
  assets: Map<string, BuildAssetMeta>;
};

function readBuild(dist: string): Build {
  const manifest = (readOptionalBuildJson(dist, 'manifest.json') ?? {}) as {
    title?: unknown;
    modes?: { tap?: string }[];
    playArea?: { tap?: string } | false;
  };
  const taps = manifest.modes?.[0]?.tap ?? (manifest.playArea || undefined)?.tap;
  return {
    dist,
    design: (readOptionalBuildJson(dist, 'design/design.json') ?? EMPTY_DESIGN) as DesignDoc,
    title: typeof manifest.title === 'string' ? manifest.title : 'Local game',
    firstTap: taps?.split('>')[0]!.trim() || undefined,
    assets: readBuildAssetInfo(dist),
  };
}

/** Collects the build files that finish downloading until `close`. */
function recordFiles({ dist, assets }: Build) {
  const realDist = realpathSync(dist);
  const seen = new Map<string, SlowPhoneFile>();
  const pending = new Set<Promise<void>>();
  let closed = false;
  return {
    seen,
    pending,
    close: () => {
      closed = true;
    },
    record: (request: Request) => {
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
          seen.set(relPath, classifySlowPhoneFile({ path: relPath, bytes, rawBytes, compressed }, assets.get(relPath)));
        })
        .catch(() => undefined)
        .finally(() => pending.delete(task));
      pending.add(task);
    },
  };
}

function signal() {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

/** Notes each held kind's requests, and never answers those of `hold.kind`; `end` comes `hold.ms` after the first. */
function holdRequests(assets: Build['assets'], hold?: Hold) {
  const requested: Kinds = new Map();
  const first = signal();
  const end = signal();
  let timer: ReturnType<typeof setTimeout> | undefined;
  return {
    requested,
    first: first.promise,
    end: end.promise,
    stop: () => clearTimeout(timer),
    beforeFile: async (path: string, query: URLSearchParams): Promise<boolean> => {
      const file = decodeURIComponent(path);
      // One request for several files: refuse it, so that the app asks for each and only this kind is held.
      if (hold && query.has('more')) return false;
      const kind = heldKind(file, assets.get(file)?.kind);
      if (!kind) return true;
      const asked = requested.get(kind) ?? { firstMs: performance.now(), files: new Set<string>() };
      requested.set(kind, asked);
      asked.files.add(file);
      if (kind !== hold?.kind) return true;
      timer ??= setTimeout(end.resolve, hold.ms);
      first.resolve();
      return new Promise<boolean>(() => undefined);
    },
  };
}

/**
 * One cold load, in a fresh browser with no cache and no service worker, so every file passes `beforeFile`, whether the
 * game or the app asks for it.
 */
async function loadBuild(build: Build, shell: Shell, hold?: Hold): Promise<Load> {
  const { seen, pending, close, record } = recordFiles(build);
  const stopCounting = hold ? () => undefined : close;
  const holding = holdRequests(build.assets, hold);
  const { requested } = holding;
  const browser = await launch(shell.software, true, true, shell.software ? ['--disable-gpu'] : []);
  const open = async () => {
    const { page, errors } = await openShell(browser, {
      game: { dist: build.dist },
      server: shell.server,
      web: shell.web,
      design: build.design,
      title: build.title,
      width: PHONE_WIDTH,
      height: PHONE_HEIGHT,
      deviceScaleFactor: 1,
      gameConsole: true,
      initScript: watchLoadingClose,
      onPage: async (opened: Page) => {
        await opened.exposeBinding('__ogmSlowPhoneLoadingClosed', stopCounting);
        opened.on('requestfinished', record);
      },
      beforeFile: holding.beforeFile,
    });
    await waitForGameShown(page, LOAD_MS);
    stopCounting();
    // The title can be used when it takes the first tap that playtest would give it.
    if (build.firstTap) await tapTarget(page, build.firstTap).tap({ trial: true, timeout: TAP_MS });
    return { openMs: performance.now(), errors };
  };
  try {
    const opening = open();
    let opened: Awaited<typeof opening> | undefined;
    try {
      opened = await (hold ? Promise.race([opening, holding.end.then(() => undefined)]) : opening);
    } catch (error) {
      if (await pageExceededMemory(browser)) throw new Error('page exceeded 4 GB', { cause: error });
      // With files held, an error screen or a title that never comes is the game's answer. A lost browser is not.
      if (!hold || !requested.has(hold.kind) || !browser.isConnected()) throw error;
    }
    opening.catch(() => undefined);
    if (opened) await (hold ? Promise.race([holding.first, sleep(HOLD_EXTRA_MS)]) : sleep(SETTLE_MS));
    await Promise.all(pending);
    return { files: [...seen.values()], errors: opened?.errors ?? [], requested, openMs: opened?.openMs };
  } finally {
    holding.stop();
    await browser.close();
  }
}

/** Loads the build once more for each kind of file its normal load asked for, with that kind held back. */
async function holdKinds(build: Build, shell: Shell, normal: Load): Promise<HoldResult[]> {
  const holds: HoldResult[] = [];
  for (const kind of HELD_KINDS) {
    const asked = normal.requested.get(kind);
    if (!asked) {
      holds.push({ kind, result: 'not requested', files: [] });
      continue;
    }
    const normalMs = normal.openMs! - asked.firstMs;
    const load = await loadBuild(build, shell, { kind, ms: Math.max(0, normalMs) + HOLD_EXTRA_MS });
    const held = load.requested.get(kind);
    if (!held) throw new Error(`the load that should hold ${kind} back saw no request for them`);
    // The browser's own word that the hold worked, whichever way a file could have come.
    const leaked = load.files.find(({ path }) => heldKind(path, build.assets.get(path)?.kind) === kind);
    if (leaked) throw new Error(`the hold on ${kind} let ${leaked.path} through`);
    const heldMs = load.openMs === undefined ? undefined : load.openMs - held.firstMs;
    const files = [...held.files].sort().map((path) => ({ path, ids: build.assets.get(path)?.ids }));
    const more = [...asked.files].filter((path) => !held.files.has(path)).length;
    holds.push({ kind, result: judgeHold(normalMs, heldMs), files, more, normalMs, heldMs });
  }
  return holds;
}

const [outFile, planJson] = process.argv.slice(2);
if (!outFile || !planJson) throw new Error('missing slow-phone arguments');
const plan = JSON.parse(planJson) as Plan;
const web = fileURLToPath(new URL('./web/', import.meta.url));
const server = await serveStatic(web);
const shell: Shell = { server, web, software: plan.software };
try {
  const build = readBuild(plan.dist);
  const normal = await loadBuild(build, shell);
  const holds = await holdKinds(build, shell, normal);
  const good = plan.good ? await loadBuild(readBuild(plan.good), shell) : undefined;
  const result = {
    candidate: { files: normal.files, errors: normal.errors, holds },
    ...(good ? { good: { files: good.files, errors: good.errors } } : {}),
  };
  writeFileSync(outFile, JSON.stringify(result, null, 2));
} finally {
  await server.close();
}
