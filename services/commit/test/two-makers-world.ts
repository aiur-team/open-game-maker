import { once } from 'node:events';
import type { AddressInfo } from 'node:net';

import { serve } from '@hono/node-server';
import type { CommitOp, CommitResult } from '@ogm/contracts';
import { afterEach, beforeEach, vi } from 'vitest';

import { beginTempTest, endTempTest, testTempDir } from '../../../scripts/test/temp-directories.js';
import { offerDropper, offerLander } from '../../api/src/editor-commits/offers.js';
import { versionCommitter } from '../../api/src/editor-commits/versions.js';
import { editorCommitter } from '../../api/src/editor-commits/worker.js';
import { offersAsCommits } from '../../api/src/forks/offer-switch.js';
import { HttpCommitClient } from '../../api/src/releases/commit-client.js';
import { defaultReleaseRuntime, setReleaseRuntime } from '../../api/src/releases/routes.js';
import {
  INTERNAL_TOKEN,
  installUsers,
  makeApp,
  makeDeps,
  seedAccounts,
  type TestUser,
} from '../../api/test/helpers.js';
import { BoundaryApiClient } from '../src/boundary/api-client.js';
import { historyCopier } from '../src/copy-history.js';
import { GameRepositoryRecords } from '../src/game-repository-record.js';
import { offerCarrier } from '../src/offer-carrier.js';
import type { OperationContext } from '../src/ops/context.js';
import { executeOperation } from '../src/ops/registry.js';
import { RealBoundaryGate } from '../src/publish-gate/gate.js';
import { repoResolverForApi } from '../src/repo-resolver.js';
import { verifiedRepositoryResolver } from '../src/repo-visibility.js';
import { createCommitApp } from '../src/server.js';
import { studioCheckouts } from '../src/studio-checkout.js';
import { ACCOUNT, localGitHub, type LocalGitHub } from './two-makers-github.js';

const SERVICE_TOKEN = 'commit-service-token-for-the-two-makers-run';
const closing: (() => Promise<unknown>)[] = [];
beforeEach(beginTempTest);
afterEach(async () => {
  for (const close of closing.splice(0)) await close();
  offersAsCommits.on = false;
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  endTempTest();
});

const user = (key: string): TestUser => ({
  ...{ kind: 'user', userId: `u_maker_${key}`, displayName: `Maker ${key}`, email: `maker-${key}@example.test` },
  ...{ platformRole: 'none', capability: 'creator' },
});
export const MAKERS = [user('one'), user('two')] as const;

type Handler = (request: Request, env: never) => Response | Promise<Response>;
async function listen(handler: () => Handler): Promise<string> {
  const server = serve({
    fetch: (request, env) => handler()(request, env as never),
    ...{ hostname: '127.0.0.1', port: 0 },
  });
  if (!server.listening) await once(server, 'listening');
  closing.push(() => new Promise((resolve) => server.close(resolve)));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

/** What the API asked of the commit service, and what came back. */
type Asked = { op: CommitOp; result?: CommitResult; error?: string };

/** As `main()` in src/index.ts puts the service together, with the repositories on this machine. */
function commitService(github: LocalGitHub, apiUrl: string, asked: Asked[]) {
  const api = new BoundaryApiClient({ baseUrl: apiUrl, token: INTERNAL_TOKEN });
  const dataDirectory = testTempDir('ogm-two-makers-commit-');
  const blocklist = { load: async () => new Set<string>() };
  const git = { token: async () => 'no-token', url: github.url };
  const repos = repoResolverForApi({ apiInternalUrl: apiUrl, internalToken: INTERNAL_TOKEN });
  const operations: Omit<OperationContext, 'repos'> = {
    app: github.app,
    gate: new RealBoundaryGate({ app: github.app, api, blocklist }),
    templates: { render: async () => Promise.reject(new Error('a copy needs no template')) },
    ownRepositories: {
      records: new GameRepositoryRecords(dataDirectory),
      render: async () => Promise.reject(new Error('a copy needs no template')),
      copyHistory: historyCopier({
        ...{ ...git, blocklist: () => blocklist.load() },
        ...{ names: (gameId) => api.piiTerms(gameId), reviewed: () => [] },
      }),
      wait: async () => {},
    },
    checkouts: studioCheckouts({ ...git, dataDirectory }),
    offers: offerCarrier(git),
    builderBotLogin: 'builder-bot',
    platformIssueRepo: { owner: ACCOUNT, name: 'bugs' },
  };
  return createCommitApp({
    ...{ serviceToken: SERVICE_TOKEN, operations, sourceRepos: repos },
    repos: verifiedRepositoryResolver(repos, github.app),
    audit: { append: async () => {} },
    async execute(op, context) {
      const entry: Asked = { op };
      asked.push(entry);
      try {
        return (entry.result = await executeOperation(op, context));
      } catch (error) {
        entry.error = (error as Error).message;
        throw error;
      }
    },
  });
}

/**
 * The API with an empty database and the commit service, each on a port of this machine and talking to each other over
 * it. Faked are GitHub, the sign-in, the builder (`Studio.build`) and the rights check of a build's assets, which needs
 * the built gm CLI and has no assets to look at here.
 */
export async function studioOnThisMachine() {
  vi.stubEnv('OGM_APP_ORIGIN', 'https://app.example.test');
  vi.stubEnv('OGM_SESSION_SECRET', 'session-secret-for-tests-0123456789abcdef');
  vi.stubEnv('OGM_WS_TOKEN_SECRET', 'ws-token-secret-for-tests-0123456789');
  for (const host of ['OGM_ASSETS_ROOT', 'OGM_ASSET_CDN_ATTENTION']) vi.stubEnv(host, undefined);
  const { fetch } = globalThis;
  vi.stubGlobal('fetch', async (input: string | URL | Request, init?: RequestInit) => {
    const { hostname } = new URL(input instanceof Request ? input.url : input);
    if (hostname !== '127.0.0.1') throw new Error(`the run asked for ${hostname}`);
    return fetch(input, init);
  });
  offersAsCommits.on = true;

  const github = localGitHub();
  const asked: Asked[] = [];
  const apps: { api?: Handler; commit?: Handler } = {};
  const [apiUrl, commitUrl] = [await listen(() => apps.api!), await listen(() => apps.commit!)];
  const deps = makeDeps();
  Object.assign(deps.config, {
    ...{ commitInternalUrl: commitUrl, commitServiceToken: SERVICE_TOKEN },
    instanceRepo: { owner: ACCOUNT, name: 'games' },
  });
  installUsers(deps, MAKERS);
  seedAccounts(deps, MAKERS);
  setReleaseRuntime(deps, { ...defaultReleaseRuntime(deps), checkRights: async () => [] });
  const { app } = await makeApp(deps);
  apps.api = app.fetch as Handler;
  apps.commit = commitService(github, apiUrl, asked).fetch as Handler;

  const options = { commit: new HttpCommitClient(commitUrl, SERVICE_TOKEN), tell: async () => false };
  /** Who is at fault for an answer that isn't ok; undefined for one that is. */
  const blame = ({ op, result, error }: Asked): string | undefined => {
    if (result?.ok) return undefined;
    const shas = [...new Set(JSON.stringify(op).match(/\b[0-9a-f]{40}\b/gu) ?? [])];
    const unknown = shas.filter((sha) => !github.names().some((name) => github.holds(name, sha)));
    if (unknown.length) return `the app is wrong: it sent ${op.kind} with ${unknown.join()}, which no repository holds`;
    return `the commit service refused ${op.kind} of ${op.gameId}: ${error ?? JSON.stringify(result)}`;
  };
  const rounds = [editorCommitter, versionCommitter, offerLander, offerDropper].map((round) => round(deps, options));
  /** Two rounds of `startEditorCommits`: saves that came with an offer wait for the offer's own commit. */
  const background = async () => {
    for (const round of [...rounds, ...rounds]) await round();
    /* The app tries a refused one again and tells no maker. */
    const refused = asked.flatMap((each) => blame(each) ?? []);
    if (refused.length) throw new Error(refused.join('\n'));
  };
  /** The last of this kind that the app sent for a game. */
  const lastSent = <K extends CommitOp['kind']>(gameId: string, kind: K) =>
    asked
      .map(({ op }) => op)
      .filter((op): op is Extract<CommitOp, { kind: K }> => op.kind === kind && op.gameId === gameId)
      .at(-1);
  return { deps, apiUrl, github, asked, background, blame, lastSent };
}

export type Machine = Awaited<ReturnType<typeof studioOnThisMachine>>;
