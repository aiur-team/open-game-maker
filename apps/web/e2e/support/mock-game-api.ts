import { readFileSync } from 'node:fs';

import type { Page, Route } from '@playwright/test';

import type { DesignDoc, EditorCommand, Patch, WorkingSet } from '@ogm/contracts/browser';

import { inverseCommandsForControls } from '../../../../services/api/src/design/inverse-commands';
import type { TransactionBody } from '../../src/features/editor/api';
import { bridgeOrigin } from './visibility';

export type ScriptedTransactionResult = 'conflict' | 'lease-lost' | 'success';

export type GameApiFixture = {
  readonly attempts: TransactionBody[];
  readonly transactions: TransactionBody[];
  readonly transactionStreamReady: Promise<void>;
  readonly headRev: number;
  script(...results: ScriptedTransactionResult[]): void;
};

/** The API names the account on each of its answers. */
const SESSION = { 'x-ogm-user-id': 'u1', 'x-ogm-capability': 'creator', 'x-ogm-platform-role': 'none' };

type Logged = TransactionBody & { rev: number; inverseCommands?: EditorCommand[] };
const since = (log: Logged[], query: URLSearchParams) => log.filter(({ rev }) => rev > Number(query.get('after')));

export const buildId = 'b_01BX5ZZKBKACTAV9WEVGEMMVRZ';
/** Players have a version, of an older build. */
const released = { buildId, released: true, live: null };
/* The Draft path starts from the fixture build's folded design, as the API's base doc does for a real build. */
const buildDesign = new URL('../fixtures/bridge-game/design/design.json', import.meta.url);

const gameOf = (id: string, title: string) => ({
  ...{ id, ownerId: 'u1', title, canEdit: true },
  ...{ visibility: 'private', repoVisibility: 'private' },
});
/** A build that came without anything to ask its maker (#5277). */
const NOTHING_TO_ASK = { carried: [], renamed: [], needsChoice: [], conflicts: [], dropped: [] };

export async function installGameApi(
  page: Page,
  initialDesign?: DesignDoc,
  title = 'Goblin Cellar',
  gameId = 'game',
): Promise<GameApiFixture> {
  let rev = 4;
  let lease = 6;
  let leaseTaken = false;
  let doc = initialDesign ?? (JSON.parse(readFileSync(buildDesign, 'utf8')) as DesignDoc);
  const baseline = doc;
  const working = { entries: {} } as WorkingSet;
  const attempts: TransactionBody[] = [];
  const transactions: TransactionBody[] = [];
  const log: Logged[] = [];
  const scripted: ScriptedTransactionResult[] = [];
  let markTransactionStreamReady: () => void = () => undefined;
  const transactionStreamReady = new Promise<void>((resolve) => {
    markTransactionStreamReady = resolve;
  });

  await page.route('**/api/v1/**', async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname.slice('/api/v1'.length).replace(`/games/${gameId}`, '/games/game');
    if (path === '/me') return json(route, { user: { id: 'u1' }, platformRole: 'none', capability: 'creator' });
    if (path === '/notifications/stream') return eventStream(route);
    if (path === '/notifications' && request.method() === 'GET') return json(route, []);
    if (path === '/games/game' && request.method() === 'GET') {
      return json(route, gameOf(gameId, title));
    }
    if (path === '/jobs' && request.method() === 'GET') return json(route, { jobs: [] });
    if (path === '/games/game/workers' && request.method() === 'GET') return json(route, { workers: [] });
    if (path === '/games/game/editor/fallback' && request.method() === 'GET')
      return json(route, { mode: 'request', palette: { categories: [], items: [] } });
    if (path === '/games/game/editor/scenes' && request.method() === 'GET') return json(route, { scenes: [] });
    if (path === '/games/game/editor/library' && request.method() === 'GET')
      return json(route, { groups: [], packs: [], items: [] });
    if (path === '/games/game/published') return json(route, { error: 'not_found' }, 404);
    if (path === '/games/game/saves') return json(route, { error: 'not_found' }, 404);
    if (path === '/games/game/branches/main/design' && request.method() === 'GET') {
      return json(route, { rev, buildId, doc });
    }
    if (path === '/games/game/branches/main/editor/baseline')
      return json(route, { ...released, rev, doc: baseline, overrides: Object.keys(working.entries).sort() });
    if (/^\/games\/game\/branches\/main\/reapply\/[^/]+$/u.test(path) && request.method() === 'GET')
      return json(route, NOTHING_TO_ASK);
    if (path === '/games/game/branches/main/lease') {
      if (request.method() === 'POST') lease += 1;
      leaseTaken = false;
      return json(route, { token: lease, expiresAt: '2026-11-02T03:00:00.000Z' }, 200, SESSION);
    }
    if (path === '/games/game/branches/main/lease/heartbeat' && request.method() === 'POST') {
      if (leaseTaken) return json(route, { holder: 'other-device' }, 423);
      return json(route, { token: lease, expiresAt: '2026-11-02T03:01:00.000Z' });
    }
    if (path === '/games/game/branches/main/transactions' && request.method() === 'GET') {
      if (url.searchParams.get('format') === 'json') return json(route, since(log, url.searchParams));
      await eventStream(route);
      markTransactionStreamReady();
      return;
    }
    if (path === '/games/game/branches/main/transactions' && request.method() === 'POST') {
      const body = request.postDataJSON() as TransactionBody;
      attempts.push(body);
      const result = scripted.shift() ?? 'success';
      if (result === 'conflict') {
        rev = Math.max(rev + 1, 9);
        return json(route, { headRev: rev }, 409);
      }
      leaseTaken = result === 'lease-lost';
      if (leaseTaken) return json(route, { holder: 'other-device' }, 423);
      if (body.baseRev !== rev) return json(route, ...answerAgain(log, body, rev));
      const inverseCommands = overrideControls(working, body.commands);
      doc = applyPatches(doc, body.patches);
      rev += 1;
      transactions.push(body);
      log.push({ ...body, rev, inverseCommands });
      return json(route, { rev, inverseCommands });
    }
    return json(route, { error: 'not_mocked', path, method: request.method() }, 404);
  });

  await installFrameAssetApi(page);

  return {
    attempts,
    transactions,
    transactionStreamReady,
    get headRev() {
      return rev;
    },
    script: (...results) => scripted.push(...results),
  };
}

/** Model the app-origin frame binding and byte endpoints for synthetic game fixtures. */
export async function installFrameAssetApi(page: Page): Promise<void> {
  await page.route('**/api/v1/artifacts/**', async (route) => {
    const request = route.request();
    const pathname = new URL(request.url()).pathname;
    if (pathname === '/api/v1/artifacts/access' && request.method() === 'POST') return json(route, { allowed: true });
    if (/^\/api\/v1\/artifacts\/frame-bindings(?:\/renew)?$/u.test(pathname) && request.method() === 'POST')
      return json(route, { binding: `fixture.${'a'.repeat(43)}`, renewInMs: 3_600_000 });
    const match =
      /^\/api\/v1\/artifacts\/(?:bytes\/([^/]+)\/([^/]+)|(?:preview-bytes|live-bytes)\/([^/]+)\/[^/]+\/([^/]+))\/(.+)$/u.exec(
        pathname,
      );
    if (!match) return route.fallback();
    if (request.method() !== 'GET' && request.method() !== 'HEAD') return route.fulfill({ status: 405 });
    const game = match[1] ?? match[3];
    const build = match[2] ?? match[4];
    let upstream: Awaited<ReturnType<Route['fetch']>>;
    let bytes: Buffer;
    try {
      upstream = await route.fetch({ url: `${bridgeOrigin}/g/${game}/${build}/${match[5]}` });
      bytes = await upstream.body();
    } catch (error) {
      // A page or test that ends mid-fetch disposes the response; that request no longer matters.
      if (/disposed|closed|Test ended/u.test(String(error))) return route.abort().catch(() => undefined);
      throw error;
    }
    const type = upstream.headers()['content-type'] ?? 'application/octet-stream';
    const body =
      match[5] === 'index.html'
        ? bytes
            .toString('utf8')
            .replaceAll('new URL(document.referrer).origin', JSON.stringify(new URL(request.url()).origin))
        : bytes;
    return route.fulfill({
      status: upstream.status(),
      headers: {
        'content-type': 'application/octet-stream',
        'x-ogm-asset-content-type': type,
        'x-ogm-transformed-integrity': 'identity',
        'cache-control': 'no-store',
      },
      body: request.method() === 'HEAD' ? '' : body,
    });
  });
}

/** As in the API, only one change can follow a revision. The same one, sent again, gets the same answer. */
function answerAgain(log: Logged[], sent: TransactionBody, headRev: number): [object, number?] {
  const saved = log.find(({ baseRev }) => baseRev === sent.baseRev);
  const content = ({ leaseToken, commands, patches }: TransactionBody) =>
    JSON.stringify([leaseToken, commands, patches]);
  if (saved && content(saved) === content(sent)) return [{ rev: saved.rev, inverseCommands: saved.inverseCommands }];
  return [{ headRev }, 409];
}

/** Keep the creator's overrides as the API does, and answer the commands that put back what was there. */
function overrideControls(working: WorkingSet, commands: readonly EditorCommand[]) {
  const { entries } = working;
  const inverse = inverseCommandsForControls(commands, working);
  for (const command of commands) {
    if (command.op === 'invoke') continue;
    for (const target of command.targets === 'global' ? ['global'] : command.targets) {
      const key = `${command.control}@${target}` as const;
      if (command.op === 'set') entries[key] = { ...entries[key]!, value: command.value };
      else delete entries[key];
    }
  }
  return inverse;
}

function applyPatches(doc: DesignDoc, patches: readonly Patch[]): DesignDoc {
  const next = structuredClone(doc) as Record<string, unknown>;
  for (const patch of patches) {
    let parent = next;
    for (const segment of patch.path.slice(0, -1)) {
      parent = parent[String(segment)] as Record<string, unknown>;
    }
    const key = String(patch.path.at(-1));
    if (patch.op === 'remove') delete parent[key];
    else parent[key] = structuredClone(patch.value);
  }
  return next as DesignDoc;
}

async function json(route: Route, body: unknown, status = 200, headers = {}): Promise<void> {
  await route.fulfill({ status, headers, contentType: 'application/json', body: JSON.stringify(body) });
}

async function eventStream(route: Route): Promise<void> {
  await route.fulfill({ status: 200, contentType: 'text/event-stream', body: 'retry: 60000\n\n' });
}
