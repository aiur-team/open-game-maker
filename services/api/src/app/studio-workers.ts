import { createIntake, startFeedConsumers } from '@ogm/builder';

import { startAnalyticsRetention } from '../analytics/retention.js';
import { createApplyUsage, startUsageReconciler } from '../budget/aiur-usage.js';
import { startEstimateRefinement } from '../budget/estimate.js';
import { startAppCheckQueue } from '../builds/app-check-queue.js';
import { createFirstPlayableNotifier } from '../builds/first-playable-notifications.js';
import { finishRun, startBuildSweep } from '../builds/publish.js';
import { warmStyleFamilies } from '../catalog/routes.js';
import { reconcileAdvances } from '../commands/advance.js';
import { hostCostReaders } from '../costs/readers.js';
import { connectCostStops } from '../costs/connect.js';
import { writeAgentRulesFile } from '../energy/agent-rules.js';
import { checkLimits } from '../costs/limits.js';
import { startCostReadings } from '../costs/schedule.js';
import { isStopped } from '../costs/stops.js';
import { syncStops } from '../costs/sync.js';
import { createDecisionWaitPoller } from '../decision-waits/poller.js';
import { createWaitTickets } from '../decision-waits/tickets.js';
import { startEditorCommits } from '../editor-commits/worker.js';
import { queueEnergyReminders } from '../energy/reminders.js';
import { readEnergySnapshot } from '../energy/source.js';
import { sendResourceThresholdMail } from '../energy/threshold-mail.js';
import { executorNotifyTick } from '../executor-thread/notify-loop.js';
import { startOriginalWatch } from '../external-games/watch.js';
import { startDraftCleanup } from '../game-drafts/cleanup.js';
import { startRepositoryWatch } from '../games/repository-watch.js';
import { workerSkillPack } from '../internal/worker-skills.js';
import { daemonRowForGame } from '../jobs/daemons.js';
import { createPlannerTerminals } from '../jobs/planner-terminals.js';
import { applyAiurEvent, applyIssueSnapshot, applyProgress, reconcileFiledTickets } from '../jobs/projection.js';
import { activeJobs, byTicket, findJobRow } from '../jobs/repo.js';
import { startScheduler } from '../jobs/scheduler.js';
import { markPaused, markRunning } from '../jobs/spend-cap.js';
import { markJobTerminal } from '../jobs/terminal.js';
import { createTicketRecovery, resetTicketSequences } from '../jobs/ticket-recovery.js';
import { createWorkDispatch } from '../jobs/work-dispatch.js';
import { getNotifyRuntime } from '../notify/routes.js';
import { currentLiveVersion } from '../previews/live.js';
import { startPreviewRelay } from '../previews/relay.js';
import { startInputChecks } from '../input-checks/start.js';
import { startProdFeed } from '../promotions/feed.js';
import { settlePreviewDismissal } from '../previews/store.js';
import { previewTicketVerifier } from '../previews/ticket.js';
import { withQaAiur } from '../qa/aiur.js';
import { endQaReviewDaemon } from '../qa/daemon-lifecycle.js';
import { startQaReportDelivery } from '../reports/qa-outbox.js';
import { reviewClientForGame } from '../review-rounds/daemon.js';
import { reviewDeliveryGuards } from '../review-rounds/delivery-source.js';
import { startReviewDeliveryTimer } from '../review-rounds/delivery-timer.js';
import { recordReconcileHeartbeat } from '../review-rounds/heartbeat.js';
import { reviewPlayGate } from '../review-rounds/play-gate.js';
import { createReadyReviewNotifier, startReadyReviewNotifier } from '../review-rounds/ready-notifications.js';
import { createReviewSync } from '../review-rounds/runner.js';
import { startTaskRetirementSweep, ticketOpenForReminder } from '../review-rounds/task-retirement.js';
import { startBriefingPush } from '../voice/briefing-push.js';
import { startTracker } from '../worker-progress/closed-tickets.js';
import { questionSession } from '../voice/question-session.js';
import { ticketSession } from '../voice/ticket.js';
import { every, startAiurLoops } from './aiur-loops.js';
import { connectStudio, type StudioEnv } from './studio-clients.js';
import type { AppDeps } from './types.js';

type Studio = { deps: AppDeps; env: StudioEnv } & ReturnType<typeof connectStudio> & ReturnType<typeof jobLifecycle>;

/** What the workers that move jobs share: their budget defaults and how a job runs, pauses and ends. */
function jobLifecycle(deps: AppDeps) {
  const { db, sqlite, log } = deps;
  const budgetDefaults = {
    dailyAllowanceMicroUsd: deps.config.defaultDailyAllowanceMicroUsd,
    creatorJobLimit: deps.config.creatorJobLimit,
    defaultAllowanceConfigured: deps.config.defaultDailyAllowanceConfigured,
    resetZone: deps.config.resetZoneDefault,
  };
  const lifecycleDeps = { db, sqlite, events: deps.events, defaults: budgetDefaults };
  const plannerTerminals = createPlannerTerminals(
    db,
    (jobId, state) => finishRun(deps, jobId, state),
    (error) => log({ event: 'planner_terminal_error', error: error instanceof Error ? error.name : 'unknown' }),
  );
  const projectionDeps = {
    db,
    events: deps.events,
    jobs: { byTicket: (daemonSlug: string, ticket: string) => byTicket(db, daemonSlug, ticket) },
    lifecycle: {
      markRunning: (jobId: string) => void markRunning(lifecycleDeps, jobId),
      markPaused: (jobId: string, reason: 'over_reservation' | 'budget_exhausted' | 'admin') =>
        void markPaused(lifecycleDeps, jobId, reason),
      markTerminal: (jobId: string, state: 'done' | 'failed' | 'cancelled') =>
        void plannerTerminals.apply(jobId, state),
    },
  };
  return { budgetDefaults, lifecycleDeps, plannerTerminals, projectionDeps };
}

function studioIntake(studio: Studio, seams: ReturnType<typeof createWorkDispatch>['intake']) {
  const { deps, env, lifecycleDeps, projectionDeps } = studio;
  const { db, log } = deps;
  return createIntake({
    db,
    ...seams,
    skillPack: workerSkillPack(),
    plannerTicketLimit: env.OGM_NEW_GAME_PLAN_TICKET_LIMIT,
    qaFirstPlayableFile: env.OGM_QA_FIRST_PLAYABLE_FILE || undefined,
    stopped: () => isStopped(db, 'agents'),
    coreRepo: env.OGM_CORE_BUMP_CORE_REPO || undefined,
    failJob: (jobId) => markJobTerminal(lifecycleDeps, jobId, 'failed'),
    cancelJob: (jobId) => markJobTerminal(lifecycleDeps, jobId, 'cancelled'),
    subscribeAdmitted(listener) {
      return deps.events.on('job.changed', ({ jobId, state }) => {
        if (state === 'admitted' || state === 'queued') listener(jobId);
      });
    },
    onJobChanged: (event) => {
      deps.events.emit('job.changed', event);
      if (event.state === 'filed') {
        const daemon = daemonRowForGame(db, event.gameId);
        const job = findJobRow(db, event.jobId);
        if (daemon && job.aiurIssueNumber !== null)
          reconcileFiledTickets(projectionDeps, daemon.slug, String(job.aiurIssueNumber));
      }
    },
    alert: (event) => log({ event: 'job_intake_alert', ...event }),
    sweepMs: env.OGM_INTAKE_SWEEP_SECONDS * 1000,
  });
}

// Tickets parked on a decision start as soon as it is answered, with no Executor step (#680).
function studioDecisionWaits(studio: Studio) {
  const { deps, env, fleet, daemonDirectory, qaAiur, reviewIssues } = studio;
  const { db, sqlite, log } = deps;
  const syncReviewRounds = createReviewSync({
    db,
    sqlite,
    instanceOwnerId: deps.config.instanceOwnerId,
    publishReminder: (notification) => getNotifyRuntime(deps).deliverStored(notification),
    clientForGame: withQaAiur(db, qaAiur, reviewClientForGame(db, fleet)),
    clientForInboxSource: async (source) => {
      const daemon = source.slice('core:'.length);
      const client =
        deps.registry.coreAiurClients.find((entry) => entry.id === daemon)?.client ??
        (daemon === 'core' ? deps.registry.coreAiurClient : null);
      if (!client) throw new Error('inbox_daemon_unavailable');
      return client;
    },
    settlePreviewDismissal: (gameId, ticket, buildId, at) => settlePreviewDismissal(deps, gameId, ticket, buildId, at),
    backgroundDeliveries: true,
    ...reviewDeliveryGuards(deps),
    issues: reviewIssues,
    log,
  });
  return createDecisionWaitPoller({
    daemons: async () =>
      (await fleet.listDaemons())
        .filter(({ status }) => status === 'running' || status === 'idle')
        .map(({ slug, repo }) => ({ slug, repo })),
    clientFor: daemonDirectory.clientForSlug,
    tickets: createWaitTickets(env.OGM_INTAKE_GITHUB_TOKEN),
    syncReviewRounds: async () => {
      try {
        await syncReviewRounds();
      } finally {
        await reconcileAdvances(deps);
      }
    },
    log,
  });
}

function studioBriefingPush({ deps, env, budgetDefaults }: Studio): () => void {
  const { db, sqlite, log } = deps;
  return env.OGM_VOICE_HOST_INTERNAL_URL && env.OGM_VOICE_INTERNAL_SECRET
    ? startBriefingPush({
        db,
        sqlite,
        events: deps.events,
        defaults: budgetDefaults,
        ...(deps.config.instanceOwnerId ? { instanceOwnerId: deps.config.instanceOwnerId } : {}),
        questionSession: (gameId) => questionSession(deps, gameId),
        ticketSession: (target) => ticketSession(deps, target),
        url: env.OGM_VOICE_HOST_INTERNAL_URL,
        secret: env.OGM_VOICE_INTERNAL_SECRET,
        log,
      })
    : () => {};
}

async function startBeforeRoutes(studio: Studio) {
  const { deps, env, issues, fleet, lifecycleDeps, plannerTerminals } = studio;
  const { db, sqlite, log } = deps;
  const workDispatch = createWorkDispatch(deps, env, { issues, fleet, lifecycle: lifecycleDeps, log });
  const intake = studioIntake(studio, workDispatch.intake);
  const stopAnalyticsRetention = startAnalyticsRetention({
    sqlite,
    retentionDays: deps.config.analyticsRetentionDays,
    log,
  });
  await plannerTerminals.reconcile();
  const stopWork = workDispatch.start(intake, env.OGM_AIUR_ENABLED);
  const stopDraftCleanup = startDraftCleanup(deps);
  const stopScheduler = startScheduler({
    ...lifecycleDeps,
    log,
    qaFirstPlayableFile: env.OGM_QA_FIRST_PLAYABLE_FILE || undefined,
  });
  const stopPlannerTerminals = plannerTerminals.start();
  const stopEstimateRefinement = startEstimateRefinement({ db, events: deps.events, log });
  const stopAppCheckQueue = startAppCheckQueue(deps);
  const stopBuildSweep = startBuildSweep(deps, { graceMs: 30 * 60_000, intervalMs: 60_000 });
  const stopEditorCommits = startEditorCommits(deps);
  const stopRepositoryWatch = startRepositoryWatch(deps);
  const stopTaskRetirements = startTaskRetirementSweep(deps);
  const inputChecks = startInputChecks(deps);
  const prodFeed = startProdFeed(deps);
  const decisionWaits = studioDecisionWaits(studio);
  const stopBriefingPush = studioBriefingPush(studio);
  return {
    stopAnalyticsRetention,
    stopWork,
    stopDraftCleanup,
    stopScheduler,
    stopPlannerTerminals,
    stopEstimateRefinement,
    stopAppCheckQueue,
    stopBuildSweep,
    stopEditorCommits,
    stopRepositoryWatch,
    stopTaskRetirements,
    inputChecks,
    prodFeed,
    decisionWaits,
    stopBriefingPush,
  };
}

const startUsage = ({ deps, fleet, lifecycleDeps }: Studio) =>
  startUsageReconciler({
    ...lifecycleDeps,
    daemonFor: async (gameId) => {
      const row = daemonRowForGame(deps.db, gameId);
      return row ? ((await fleet.daemonFor(row.slug))?.client ?? null) : null;
    },
    applyUsage: createApplyUsage(lifecycleDeps),
    log: deps.log,
  });

const startFeed = ({ deps: { db, log }, fleet, issues, projectionDeps }: Studio) =>
  startFeedConsumers({
    fleet,
    db,
    activeJobs: (daemonSlug) => activeJobs(db, daemonSlug),
    onMissingIssue: createTicketRecovery(projectionDeps, (repo, issueNumber) => issues.labels(repo, issueNumber)),
    onFeedReset: (daemonSlug) => resetTicketSequences(db, daemonSlug),
    apply: {
      record: (daemonSlug, record) => void applyAiurEvent(projectionDeps, daemonSlug, record),
      issue: (daemonSlug, ticket, issue) => void applyIssueSnapshot(projectionDeps, daemonSlug, ticket, issue),
      progress: (daemonSlug, ticket, progress) => void applyProgress(projectionDeps, daemonSlug, ticket, progress),
    },
    log,
  });

function startResourceMail(deps: AppDeps, maintainers: ReadonlySet<string>) {
  const { db, log } = deps;
  let pending: Promise<void> | null = null;
  const tick = () => {
    if (pending || !deps.registry.mailSender) return;
    const mail = deps.registry.mailSender;
    pending = readEnergySnapshot(
      {
        db,
        zone: deps.config.resetZoneDefault,
        readings: deps.registry.energyReadings,
        netlifyLog: deps.registry.energyNetlifyLog,
      },
      new Date(),
    )
      .then((snapshot) => sendResourceThresholdMail(db, mail, snapshot.resources, maintainers))
      .catch((error: unknown) => log({ event: 'resource_threshold_mail_error', error: (error as Error).name }))
      .finally(() => {
        pending = null;
      });
  };
  tick();
  const timer = setInterval(tick, 60_000);
  timer.unref();
  return { stop: () => clearInterval(timer), idle: () => pending };
}

// Remind me on the Limit reached sheet (#2255).
function startEnergyReminders(deps: AppDeps): () => void {
  const { db, sqlite, log } = deps;
  const timer = setInterval(() => {
    try {
      for (const notification of queueEnergyReminders(db, sqlite, new Date()))
        void getNotifyRuntime(deps)
          .deliverStored(notification)
          .catch((error: unknown) => log({ event: 'energy_reminder_delivery_error', error: (error as Error).name }));
    } catch (error) {
      log({ event: 'energy_reminder_error', error: (error as Error).name });
    }
  }, 60_000);
  timer.unref();
  return () => clearInterval(timer);
}

async function startAfterRoutes(
  studio: Studio,
  early: Awaited<ReturnType<typeof startBeforeRoutes>>,
  maintainers: ReadonlySet<string>,
  stopTracker: () => void,
) {
  const { deps, env, fleet } = studio;
  const { db, log } = deps;
  const { decisionWaits } = early;
  const qaReportDelivery = startQaReportDelivery(deps);
  const resourceMail = startResourceMail(deps, maintainers);
  const costReadings = startCostReadings(deps, hostCostReaders(env), async (now) => {
    await checkLimits(deps, now, maintainers);
    await syncStops(deps);
  });
  const reviewNotifications = startReadyReviewNotifier(
    createReadyReviewNotifier(deps, {
      deliver: (notification) => getNotifyRuntime(deps).deliverStored(notification, { retryFailures: true }),
      canNotify: (gameId, ticket) => ticketOpenForReminder(deps, `game:${gameId}`, ticket),
    }),
    Math.max(30_000, env.OGM_COMMAND_POLL_MS),
    log,
  );
  const firstPlayableNotifications = startReadyReviewNotifier(
    createFirstPlayableNotifier(deps, (notification) =>
      getNotifyRuntime(deps).deliverStored(notification, { retryFailures: true }),
    ),
    Math.max(30_000, env.OGM_COMMAND_POLL_MS),
    log,
  );
  const stopEnergyReminders = startEnergyReminders(deps);
  const originalWatch = startOriginalWatch(deps);
  // Give the first scheduled pass one interval to start before the independent monitor checks it.
  recordReconcileHeartbeat(db, Date.now());
  const aiur = startAiurLoops(env.OGM_AIUR_ENABLED, {
    feed: () => startFeed(studio),
    usageReconciler: () => startUsage(studio),
    reviewDelivery: () => ({ stop: startReviewDeliveryTimer(deps, env.OGM_COMMAND_POLL_MS) }),
    executorNotify: () => every(executorNotifyTick(deps), 30_000),
    decisionWaits: () => (decisionWaits.start(env.OGM_COMMAND_POLL_MS), decisionWaits),
  });
  if (!env.OGM_AIUR_ENABLED) log({ event: 'aiur_off' });

  await fleet
    .refreshManagedHooks()
    .catch((error: unknown) =>
      log({ event: 'daemon_hooks_refresh_failed', reason: error instanceof Error ? error.name : 'unknown_error' }),
    );
  return {
    stop: () => {
      resourceMail.stop();
      costReadings.stop();
      early.prodFeed.stop();
      early.inputChecks.stop();
      stopTracker();
      early.stopWork();
      early.stopDraftCleanup();
      early.stopAnalyticsRetention();
      early.stopScheduler();
      early.stopPlannerTerminals();
      early.stopEstimateRefinement();
      early.stopBuildSweep();
      early.stopEditorCommits();
      early.stopRepositoryWatch();
      early.stopTaskRetirements();
      qaReportDelivery.stop();
      aiur.decisionWaits?.stop();
      aiur.reviewDelivery?.stop();
      aiur.executorNotify?.stop();
      stopEnergyReminders();
      originalWatch.stop();
      reviewNotifications.stop();
      firstPlayableNotifications.stop();
      early.stopBriefingPush();
      aiur.usageReconciler?.stop();
    },
    drains: () => ({
      feed: aiur.feed?.stop(),
      usageReconciler: aiur.usageReconciler?.idle(),
      reviewNotifications: reviewNotifications.idle(),
      qaReportDelivery: qaReportDelivery.idle(),
      firstPlayableNotifications: firstPlayableNotifications.idle(),
      appCheckQueue: early.stopAppCheckQueue(),
      resourceMail: resourceMail.idle(),
      costReadings: costReadings.idle(),
      originalWatch: originalWatch.idle(),
      qaReviewDaemon: endQaReviewDaemon(deps),
    }),
  };
}

/**
 * Starts everything only the studio (NUC) runs, in two steps around route mounting (#3336). Prod never calls this: its
 * database is a copy of the studio's, so a worker there would act on the studio's queued jobs. A worker that a player
 * route needs in both roles starts in main.ts; test/role-workers.test.ts lists what each role starts.
 */
export async function startStudio(deps: AppDeps, env: StudioEnv, maintainers: ReadonlySet<string>) {
  warmStyleFamilies();
  const clients = connectStudio(deps, env);
  const stopTracker = startTracker(deps, env.OGM_INTAKE_GITHUB_TOKEN);
  startPreviewRelay(deps, previewTicketVerifier(env.OGM_INTAKE_GITHUB_TOKEN));
  const studio: Studio = { deps, env, ...clients, ...jobLifecycle(deps) };
  // Before the workers: a stop from before the restart holds the first job already.
  connectCostStops(deps, env, studio.lifecycleDeps);
  deps.registry.agentRulesFile = env.OGM_AGENT_RULES_FILE;
  writeAgentRulesFile(deps.db, env.OGM_AGENT_RULES_FILE);
  const early = await startBeforeRoutes(studio);
  deps.reviewPlayGate = (url, userId) => reviewPlayGate(deps, url, userId);
  deps.reviewLiveVersion = (game, ticket) => currentLiveVersion(deps, game, ticket);
  // These read the mail sender and the notification runtime, which the routes' setup registers.
  return { afterRoutes: () => startAfterRoutes(studio, early, maintainers, stopTracker) };
}
