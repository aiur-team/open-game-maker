import { homedir } from 'node:os';

import { serve } from '@hono/node-server';
import {
  GameRepoTemplateSource,
  newGameStarterDirectory,
  readNewGameStarter,
  renderNewGameRepository,
} from '@ogm/game-repo-template';
import { reviewedHistory } from '@ogm/asset-cards/host-grants';
import { corePinDirectory } from '@ogm/game-repo-template/core-pin-record';
import { pinDirectory } from '@ogm/game-repo-template/host-pin-record';
import { INSTANCE_PIN } from '@ogm/game-repo-template/instance-pin-record';
import { readRepoMove } from '@ogm/game-repo-template/release-commit-map';

import { JsonlAuditWriter } from './audit.js';
import { createGitHubApp } from './auth/app.js';
import { accountRequest } from './auth/account-request.js';
import { BoundaryApiClient } from './boundary/api-client.js';
import { createBlocklistLoader } from './boundary/blocklist.js';
import { BoundaryChecker } from './boundary/checker.js';
import { startBoundaryPoller } from './boundary/poller.js';
import { loadCommitConfig } from './config.js';
import { historyCopier, upstreamCopier } from './copy-history.js';
import { offerCarrier } from './offer-carrier.js';
import { GameRepositoryRecords } from './game-repository-record.js';
import { publicRepositories } from './public-repositories.js';
import { RealBoundaryGate } from './publish-gate/gate.js';
import { repoResolverForApi } from './repo-resolver.js';
import { verifiedBoundaryCheck, verifiedRepositoryResolver } from './repo-visibility.js';
import { createCommitApp } from './server.js';
import { studioCheckouts } from './studio-checkout.js';
import { QaCreateFence } from './qa-create-fence.js';
import { DefaultTemplateSource, withGameTemplates } from './template-source.js';

async function main(): Promise<void> {
  const config = loadCommitConfig();
  const log = (entry: Record<string, unknown>) => console.log(JSON.stringify(entry));
  if (config.assetsRoot === undefined) {
    log({
      event: 'boundary-asset-library-not-configured',
      message: 'vendored asset and derivative checks require the host asset library',
    });
  }
  const github = await createGitHubApp({
    log,
    appId: config.githubAppId,
    privateKeyPath: config.githubPrivateKeyPath,
    clientId: config.githubClientId,
    clientSecret: config.githubClientSecret,
  });
  if (config.githubClientId === undefined || config.githubClientSecret === undefined) {
    // Without these the App cannot prove who controls an installation, so GitHub connections are refused.
    log({
      event: 'github-oauth-not-configured',
      message: 'set GITHUB_APP_CLIENT_ID and GITHUB_APP_CLIENT_SECRET to accept GitHub connections',
    });
  }
  const api = new BoundaryApiClient({ baseUrl: config.apiInternalUrl, token: config.internalToken });
  const blocklist = createBlocklistLoader(config.blocklistFile, (message) =>
    log({ event: 'boundary-warning', message }),
  );
  const evidence = {
    assetsRoot: config.assetsRoot,
    corePins: corePinDirectory(homedir()),
    instancePins: pinDirectory(INSTANCE_PIN, homedir()),
    grantsHome: homedir(),
  };
  const checker = new BoundaryChecker({ app: github, api, blocklist, ...evidence });
  const runBoundaryCheck = (request: Parameters<BoundaryChecker['check']>[0]) => checker.check(request);
  const verifiedCheck = verifiedBoundaryCheck(runBoundaryCheck, github);
  const gameRepos = repoResolverForApi(config);
  const app = createCommitApp({
    serviceToken: config.serviceToken,
    repos: verifiedRepositoryResolver(gameRepos, github),
    sourceRepos: gameRepos,
    audit: new JsonlAuditWriter(config.dataDirectory),
    qaCreateFence: new QaCreateFence(config.dataDirectory),
    installations: github,
    operations: {
      app: github,
      gate: new RealBoundaryGate({ app: github, api, blocklist, ...evidence }),
      assetsRoot: config.assetsRoot,
      repoMove: (gameId, repository) => readRepoMove(homedir(), gameId, repository),
      templates: withGameTemplates(new GameRepoTemplateSource(), new DefaultTemplateSource()),
      ownRepositories: {
        records: new GameRepositoryRecords(config.dataDirectory),
        render: async (templateRef, game) =>
          renderNewGameRepository(await readNewGameStarter(newGameStarterDirectory(homedir(), templateRef)), game),
        copyHistory: historyCopier({
          token: (owner) => github.gitToken(owner),
          blocklist: () => blocklist.load(),
          names: (gameId) => api.piiTerms(gameId),
          reviewed: (gameId) => reviewedHistory(homedir(), gameId),
        }),
        copyUpstream: upstreamCopier({ token: (owner) => github.gitToken(owner), log }),
        asUser: config.repositoryCreateToken ? accountRequest(config.repositoryCreateToken, log) : undefined,
        wait: (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds)),
      },
      /* Its own client: a used-up search limit must not stop the App's other requests. */
      publicRepositories: publicRepositories(async (owner) => accountRequest(await github.gitToken(owner), log)),
      checkouts: studioCheckouts({
        dataDirectory: config.dataDirectory,
        token: (owner) => github.gitToken(owner),
      }),
      offers: offerCarrier({ token: (owner) => github.gitToken(owner) }),
      builderBotLogin: config.builderBotLogin,
      platformIssueRepo: config.platformIssueRepo,
    },
    boundaryWebhook: {
      secret: config.githubWebhookSecret,
      async resolveRepository(owner, name) {
        // Every game shares the instance repository, so one repository name resolves to all of its games.
        const repositories = await api.activeRepositories();
        return repositories.filter(
          (repository) =>
            repository.owner.toLocaleLowerCase() === owner.toLocaleLowerCase() &&
            repository.name.toLocaleLowerCase() === name.toLocaleLowerCase(),
        );
      },
      run: verifiedCheck,
      onError(error) {
        log({ event: 'boundary-webhook-error', error: error instanceof Error ? error.name : 'UnknownError' });
      },
    },
  });
  const poller = startBoundaryPoller({ api, app: github, check: verifiedCheck, log });
  const server = serve({ fetch: app.fetch, hostname: '127.0.0.1', port: config.port });
  process.once('SIGTERM', () => {
    poller.stop();
    server.close();
  });
}

await main();
