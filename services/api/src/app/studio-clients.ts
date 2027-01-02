import { homedir } from 'node:os';
import { join } from 'node:path';

import { createAiurClient } from '@ogm/aiur-client';
import { createDbDaemonStore, createFleet, createIssuesClient } from '@ogm/builder';

import { createChatJobDirectory } from '../build-chat/job-directory.js';
import { hostProviderReadings } from '../energy/usage-watch.js';
import { ticketJobResolver } from '../internal/ticket-job.js';
import { recordDaemonReadTokenStatus } from '../job-commands/health.js';
import { createDaemonDirectory } from '../jobs/daemons.js';
import { activeJobsForSlug } from '../jobs/repo.js';
import { createDraftScopeAssistant } from '../new-game/draft-assistant.js';
import { plannerBaseVerifier } from '../previews/planner-base.js';
import { createQaAiurClient, withQaAiur } from '../qa/aiur.js';
import { createInvitationAccepter, createReviewRepoReader, createWriteAccessReader } from '../review-rounds/github.js';
import { registerReviewIssues } from '../review-rounds/issues.js';
import { createTicketConversationReader } from '../worker-progress/conversation.js';
import { createReviewEpisodeReader } from '../worker-progress/review-episode.js';
import { createTicketTitleReader, createWorkpadReader } from '../worker-progress/workpad.js';
import { aiurEndpoint, aiurFleet } from './aiur-loops.js';
import type { loadApiEnv } from './env.js';
import type { AppDeps } from './types.js';

/** The studio role's settings: every studio-only name it requires is set, which a prod env cannot satisfy. */
export type StudioEnv = Extract<ReturnType<typeof loadApiEnv>, { OGM_API_ROLE: 'studio' }>;

function studioFleet(deps: AppDeps, env: StudioEnv) {
  const { db, log } = deps;
  const home = homedir();
  return aiurFleet(
    env.OGM_AIUR_ENABLED,
    createFleet({
      store: createDbDaemonStore(db),
      activeJobs: async (gameSlug) => activeJobsForSlug(db, gameSlug),
      env: {
        home,
        builderBotToken: env.OGM_BUILDER_BOT_TOKEN,
        builderBotLogin: env.OGM_BUILDER_BOT_LOGIN,
        intakeLogin: env.OGM_INTAKE_BOT_LOGIN,
        assetsLocalDir: join(home, 'games', 'open-game-maker-2000', 'assets-local'),
        blobRoot: env.OGM_BLOB_ROOT,
        apiPort: env.OGM_API_PORT,
      },
      alert: (message) => log({ event: 'daemon_alert', message }),
      readTokenStatus: (daemon, missing) => recordDaemonReadTokenStatus(deps, daemon, missing),
    }),
  );
}

/** Builds the studio's aiur and GitHub clients and fills the registry seams its routes and workers read (#3336). */
export function connectStudio(deps: AppDeps, env: StudioEnv) {
  const { db } = deps;
  const aiurOn = env.OGM_AIUR_ENABLED;
  const fleet = studioFleet(deps, env);
  const daemonDirectory = createDaemonDirectory(db, fleet);
  // The QA game uses its recorder unless an isolated review-daemon check is active.
  const qaAiur = createQaAiurClient(
    db,
    () => deps.blobStore,
    () => deps.qaReviewDaemon,
  );
  const issues = createIssuesClient({ token: env.OGM_INTAKE_GITHUB_TOKEN });
  deps.aiurClientForGame = withQaAiur(db, qaAiur, daemonDirectory.clientForGame);
  deps.registry.chatJobs = createChatJobDirectory(db);
  const coreAiur = aiurEndpoint(aiurOn, env.AIUR_API_URL, env.AIUR_API_TOKEN);
  const pcAiur = aiurEndpoint(aiurOn, env.OGM_CORE_PC_AIUR_URL, env.OGM_CORE_PC_AIUR_TOKEN);
  deps.registry.energyReadings = hostProviderReadings({
    aiur: coreAiur,
    voiceEnvFile: env.OGM_VOICE_ENV_FILE,
    openRouterEnvFile: env.OGM_OPENROUTER_ENV_FILE,
    falLedger: env.OGM_FAL_LEDGER,
  });
  deps.registry.energyNetlifyLog = env.OGM_NETLIFY_DEPLOY_LOG;
  deps.registry.aiurClientFor = async (slug) =>
    slug === 'core' ? deps.registry.coreAiurClient : daemonDirectory.clientForSlug(slug);
  if (coreAiur) {
    deps.registry.coreAiurClient = createAiurClient({ ...coreAiur, supervisorToken: coreAiur.token });
    deps.registry.coreAiurClients.push({
      id: 'core',
      client: deps.registry.coreAiurClient,
      repo: deps.config.coreRepo,
    });
  }
  if (pcAiur) {
    deps.registry.coreAiurClients.push({
      id: 'pc',
      client: createAiurClient({ ...pcAiur, supervisorToken: pcAiur.token }),
      repo: deps.config.pcCoreRepo,
    });
  }
  deps.registry.draftScopeAssistant = createDraftScopeAssistant({
    db,
    repo: `${deps.config.instanceRepo.owner}/${deps.config.instanceRepo.name}`,
    issues,
    clientForSlug: daemonDirectory.clientForSlug,
  });
  deps.registry.workerWorkpad = createWorkpadReader(deps.config.instanceRepo, env.OGM_INTAKE_GITHUB_TOKEN);
  deps.registry.workerTitle = createTicketTitleReader(deps.config.instanceRepo, env.OGM_INTAKE_GITHUB_TOKEN);
  deps.registry.reviewEpisode = createReviewEpisodeReader(env.OGM_INTAKE_GITHUB_TOKEN);
  deps.registry.ticketConversation = createTicketConversationReader(env.OGM_INTAKE_GITHUB_TOKEN);
  deps.registry.issueStateWriter = issues;
  const reviewIssues = registerReviewIssues(deps.registry, env.OGM_INTAKE_GITHUB_TOKEN);
  deps.registry.reviewRepoReadable = createReviewRepoReader(env.OGM_INTAKE_GITHUB_TOKEN);
  deps.registry.botCanWrite = createWriteAccessReader(env.OGM_BUILDER_BOT_TOKEN);
  deps.registry.acceptBotInvitation = createInvitationAccepter(env.OGM_BUILDER_BOT_TOKEN);
  deps.registry.plannerBaseVerifier = plannerBaseVerifier(env.OGM_INTAKE_GITHUB_TOKEN);
  deps.registry.ticketJobResolver = ticketJobResolver(db);
  return { fleet, daemonDirectory, qaAiur, issues, reviewIssues };
}
