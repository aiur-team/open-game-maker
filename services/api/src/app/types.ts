import type { CdnTarget } from '@ogm/asset-cdn';
import type { BlobStore } from '@ogm/blob-store';
import type { AiurClient } from '@ogm/aiur-client';
import type { Principal } from '@ogm/contracts';
import type { Db, Sqlite } from '@ogm/db';

import type { AppEvents } from './events.js';
import type { Registry } from './registry.js';

export type LogLine = Record<string, unknown>;

export interface AppDeps {
  db: Db;
  sqlite: Sqlite;
  /** Present only while the operator's isolated review-daemon check is running. */
  qaReviewDaemon?: import('../qa/daemon.js').QaReviewDaemon;
  qaReviewDaemonLease?: string;
  /** Runs review Play checks asynchronously; missing means not checked. */
  reviewPlayGate?: (url: string, userId: string) => import('../review-rounds/play-gate.js').ReviewPlayStatus;
  reviewLiveVersion?: (game: import('../games/games.js').GameRow, ticket: string) => Promise<string>;
  config: {
    /** Set by scanRoutes. Prod has no build folders, so it shows the cards that the studio made (#3723). */
    production?: boolean;
    internalToken: string;
    // One bearer for prod's /internal/sync (#3322) and /internal/promotions (#3321); the studio sends it to prodApiUrl.
    promotionToken?: string;
    prodApiUrl?: string;
    /**
     * The studio's public API, set on both sides: prod passes makers' requests on to it, and the studio takes prod's
     * statements of who asks (#4734). Unset, neither does.
     */
    studioApiUrl?: string;
    /** Signs those statements, on both sides, and nothing else. */
    studioStatementKey?: string;
    // 'prod': the studio's accounts, allow list and grants are a copy of prod's; their write routes refuse.
    identitySource?: string;
    artifactProofSecret?: string;
    jobTokenSecret: string;
    blobSigningKey: string;
    appOrigin: string;
    previewOrigins?: readonly string[];
    publicApiOrigin?: string;
    /** Separate origin the public app reads game bytes, media and blobs from with signed tokens (#3305). */
    assetOrigin?: string;
    publicOrigin: string;
    roomsInternalUrl: string;
    /** Where clients open rooms WebSockets, e.g. the Railway rooms domain; unset means the Funnel /ws/rooms route. */
    roomsPublicUrl?: string;
    roomsInternalSecret: string;
    roomGrantSecret: string;
    gamesOrigin: string;
    /** Studio: the games Worker, for the pictures and trailers of the games list. */
    gamesCdnOrigin?: string;
    // Both unset in the prod role, which reaches no commit service.
    commitInternalUrl?: string;
    commitServiceToken?: string;
    gameTemplateRef: string;
    // The main instance repository, parsed from OGM_INSTANCE_REPO.
    instanceRepo: { owner: string; name: string };
    qaAiurReleaseDir?: string;
    coreRepo?: { owner: string; name: string };
    pcCoreRepo?: { owner: string; name: string };
    instanceOwnerId?: string;
    gamesRoot: string;
    newGameLogoWorkspace?: string;
    assetsRoot?: string;
    // Off until #1505 ships private releases and their backfill: the game's tested main build is its playable build.
    artifactReleaseGate?: boolean;
    /** Studio: the key that signs what the input check found (#4531), made on first use. */
    inputCheckKeyFile?: string;
    /** Prod: the public half of the studio's key; without it prod takes no version. */
    inputCheckPublicKey?: string;
    gameReleaseCheck?: boolean;
    // New Game makes a private repository for each new game (#4708).
    newGameOwnRepository?: boolean;
    requireGameGrants?: boolean;
    instanceAudience?: 'public' | 'private';
    allowLegacyFrameAssets?: boolean;
    /** Agents may sign in and act for a user (#4691); unset, their routes and credentials are refused. */
    agentSignIn?: boolean;
    vapidKeyFile: string;
    assetWatchToken?: string;
    vapidSubject: string;
    // Build chat: the relay starts only with a workspaces root; the progress poller only with a period.
    builderWorkspacesRoot?: string;
    chatPollMs?: number;
    gameConversationEnabled?: boolean;
    // Answered conversation turns one user may have in any 24 hours; unset is no cap.
    gameConversationDailyTurns?: number;
    // The editor's chat may change a game's declared settings at once (#4480); unset, every request is work.
    gameConversationChanges?: boolean;
    // An owner's chat proposal on main files its creator-edit ticket at once; off until the work seam (#3432) owns it.
    chatFilesEdits?: boolean;
    // The Executor's inbox file the aiur-off Executor thread appends handed-off messages to (#3431); unset writes none.
    executorInbox?: string;
    commandPollMs?: number;
    // false: aiur is switched off (OGM_AIUR_ENABLED); unset keeps the aiur paths, as tests build deps without it.
    aiurEnabled?: boolean;
    // How long an open design Command waits for the player before its provisional default answers it.
    designDefaultMs: number;
    // How many queued product questions put a voice-session entry in the creator's inbox (#612); 5 when unset.
    voiceQuestionsAt?: number;
    analyticsRetentionDays: number;
    // Both unset until the voice host is configured; the token route answers 503 meanwhile.
    voiceTokenSecret?: string;
    /** HMAC key shared with the games Worker for CDN play tokens (#3324); unset means no tokens. */
    playTokenSecret?: string;
    voiceWsUrl?: string;
    voiceHostInternalUrl?: string;
    voiceInternalSecret?: string;
    narrationConcurrency: number;
    defaultDailyAllowanceMicroUsd: number;
    creatorJobLimit: number;
    defaultDailyAllowanceConfigured?: boolean;
    resetZoneDefault: string;
    testerNewGamesPerDay?: number;
    plannerTicketLimit?: number;
    intakeDir?: string;
    reportBundleMaxBytes: number;
    /** Free disk space of the build store below which uploads from outside are refused; 50 when left out. */
    uploadMinFreeGb?: number;
    blobPutMaxBytes: number;
  };
  /** Tests that are not about the input check (#4531) put this in its place; main.ts never does. */
  inputChecks?: { cleared(buildId: string): boolean };
  /** Override the review feed log destination for an isolated host. */
  reviewLogPath?: string;
  blobStore: BlobStore;
  /** Overrides the `OGM_ASSET_CDN_DIR` store that publish uploads to and HEAD-verifies before a build goes live. */
  assetCdn?: CdnTarget;
  /** Overrides the @gm/host frame runtime bundle that publish uploads as the CDN frame runtime (#3324). */
  frameRuntimeSource?: string;
  events: AppEvents;
  registry: Registry;
  // A daemon is keyed by the game it builds, so routes reach it through the game id on the job they hold.
  aiurClientForGame: (gameId: string) => Promise<AiurClient>;
  /** Configured only for a verified ticketless answer transport. */
  gameConversation?: import('../game-conversation/adapter.js').GameConversationAdapter;
  /** The aiur-off Executor thread's answers, on the same transports as `gameConversation`. */
  executorConversation?: import('../executor-thread/answer.js').ExecutorConversation;
  /** The New Game talk step's ticketless answers; set with `gameConversation` from the same backends. */
  draftConversation?: import('../new-game/draft-conversation.js').DraftConversation;
  version: string;
  startedAtMs: number;
  log: (line: LogLine) => void;
}

export type ApiBindings = {
  Variables: {
    deps: AppDeps;
    principal: Principal;
    requestId: string;
    /** A request in this process, a GET unless it says how it changes something, with the caller's own credential and
     * the request's id, nothing else of it (#4787). */
    ask: (path: string, change?: { method: 'POST' | 'PATCH'; body?: object }) => Promise<Response>;
    agentAuthenticated: boolean;
    /** Studio: prod's statement of who asks, which stands in for a session (#4734). */
    statement?: import('./studio-statement.js').StudioStatement;
    /** The principal came from an asset-origin token, not a cookie. */
    assetAuthenticated?: boolean;
    /** Bearer headers for the asset token's session, for checks that re-read the session. */
    assetSessionHeaders?: Headers;
    sessionId?: string;
    keepSessionExpiry?: boolean;
  };
};
