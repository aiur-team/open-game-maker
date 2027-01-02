import type { Context } from 'hono';

import type { AiurClient } from '@ogm/aiur-client';
import type { JobKind, JobState, Principal } from '@ogm/contracts';

import type { ApiBindings } from './types.js';

export type Resolver = (c: Context<ApiBindings>) => Promise<Principal | null>;
export type GameInfo = { ownerId: string; visibility: string };
export type GameResolver = (gameId: string) => Promise<GameInfo | null>;
// The job filed as issue `identifier` in game repo `repo`, with what its after_create bundle needs (OGM-036).
export type TicketJob = {
  jobId: string;
  gameId: string;
  repo: string;
  kind: JobKind;
  game: { title: string; family: string; pov: string; genre: string; multiplayer: boolean };
  diagnostics?: { reportId: string; bundleKey: string };
};
export type TicketJobResolver = (repo: string, identifier: string) => Promise<TicketJob | null>;
export type RepoProvisioner = {
  // A new game is a folder in the instance repository: `path` is `games/<slug>`. With `ownRepository` it gets a private
  // repository of its own and `path` is `''` (#4708).
  provision(game: {
    id: string;
    title: string;
    slug: string;
    visibility: 'public' | 'private';
    ownRepository?: boolean;
    // The public GitHub repository, `owner/name`, that the game's own one starts as a copy of (#4030).
    importFrom?: string;
  }): Promise<{ owner: string; repo: string; url: string; path: string; sha: string }>;
};
// A pre-#3435 draft's worker ticket on the shared aiur daemon; new drafts have none.
export type DraftScopeAssistant = {
  close(input: { repo: string; ticket?: string; draftId: string }): Promise<void>;
  usageAvailable?(input: { repo: string; ticket: string }): Promise<boolean>;
  transcript(input: {
    repo: string;
    ticket: string;
  }): Promise<{ body: string; turn_id: string | null; role?: string; timestamp?: string }[]>;
};
// The GitHub account an App installation belongs to. A login is only answered for proof of ownership.
export type GitHubInstallationLookup = {
  // The login of the installation the creator who authorized `code` controls; null when GitHub does not report it.
  loginFor(installationId: string, code: string): Promise<string | null>;
  // The login of an installation already stored for a creator; null when the App is no longer installed on it.
  revalidate(installationId: string): Promise<string | null>;
  // False when this host cannot connect any account, because the App has no OAuth client.
  available?(): Promise<boolean>;
  // Whether the App is installed on this repository; throws when the commit service cannot say.
  installedOn?(owner: string, name: string): Promise<boolean>;
};
export type MailSender = {
  send(message: { to: string; subject: string; text: string }): Promise<void>;
};
// What the build chat needs about a job (OGM-013 owns the jobs table and registers the directory).
// `aiur` is null until the job is filed as an issue on a game daemon.
export type ChatJob = {
  jobId: string;
  gameId: string;
  ownerId: string;
  kind: JobKind;
  state: JobState;
  aiur: { daemonSlug: string; ticket: string } | null;
  // Set when the work runner filed the job's ticket (#3432): its messages go there instead of to a daemon.
  work?: import('@ogm/contracts').WorkRef;
};
export interface ChatJobDirectory {
  get(jobId: string): Promise<ChatJob | null>;
  // Jobs in `filed`, `running` or `paused_budget` with a ticket: the ones the progress poller reads.
  active(): Promise<ChatJob[]>;
}
export type AiurClientResolver = (
  daemonSlug: string,
) =>
  | (Pick<AiurClient, 'message' | 'progress' | 'decisions' | 'decision' | 'decide'> &
      Partial<Pick<AiurClient, 'answerAsCreator'>>)
  | null
  | Promise<
      | (Pick<AiurClient, 'message' | 'progress' | 'decisions' | 'decision' | 'decide'> &
          Partial<Pick<AiurClient, 'answerAsCreator'>>)
      | null
    >;
export type UserDirectory = {
  emailForUser(userId: string): Promise<string | null>;
  userIdForEmail(email: string): Promise<string | null>;
};
export interface IssueStateWriter {
  close?(repo: string, issue: number): Promise<void>;
  create?(
    repo: string,
    issue: { title: string; body: string; labels: string[] },
  ): Promise<{ number: number; url: string }>;
  findByMarkers?(repo: string, jobId: string, key: string): Promise<{ number: number } | null>;
  setStateLabel(repo: string, issue: number, state: 'cancelled', prefix?: string): Promise<void>;
}

// Seams filled by contexts from `setup(deps)`: auth adds session, user-directory and mail
// providers; accounts/games add repository provisioning and game lookup; jobs adds the ticket/chat directories;
// the daemon directory adds per-daemon aiur clients.
export interface Registry {
  principalResolvers: Resolver[];
  gameResolver: GameResolver | null;
  repoProvisioner: RepoProvisioner | null;
  // Pauses between New Game provisioning retries; tests shorten them.
  creationRetryDelaysMs: number[] | null;
  draftScopeAssistant: DraftScopeAssistant | null;
  githubInstallations: GitHubInstallationLookup | null;
  mailSender: MailSender | null;
  userDirectory: UserDirectory | null;
  ticketJobResolver: TicketJobResolver | null;
  chatJobs: ChatJobDirectory | null;
  aiurClientFor: AiurClientResolver | null;
  coreAiurClient: import('@ogm/aiur-client').AiurClient | null;
  coreAiurClients: {
    id: 'core' | 'pc';
    client: import('@ogm/aiur-client').AiurClient;
    repo?: { owner: string; name: string };
  }[];
  workerWorkpad:
    ((ticket: string, repo?: { owner: string; name: string }, updatedAt?: string | null) => Promise<string>) | null;
  workerTitle: ((ticket: string, repo?: { owner: string; name: string }) => Promise<string>) | null;
  trackerTickets:
    | ((
        repo: { owner: string; name: string },
        state: 'open' | 'closed',
        options?: { lastGood?: boolean },
      ) => Promise<{ tickets: import('../worker-progress/tracker.js').TrackerTicket[]; stale: boolean }>)
    | null;
  reviewEpisode:
    | ((repo: { owner: string; name: string }, ticket: string, labels: readonly string[]) => Promise<string | null>)
    | null;
  trackerTicket:
    | ((
        repo: { owner: string; name: string },
        id: string,
        options?: { fresh?: boolean; includeClosed?: boolean },
      ) => Promise<import('../worker-progress/tracker.js').TrackerTicket | null>)
    | null;
  openPulls:
    | ((repo: { owner: string; name: string }) => Promise<import('../worker-progress/open-pulls.js').PullsSnapshot>)
    | null;
  ticketConversation:
    | ((
        repo: { owner: string; name: string },
        ticket: string,
        slugs: string[],
        owned: boolean,
      ) => Promise<{ id?: string; text: string; at?: string }[]>)
    | null;
  plannerBaseVerifier: import('../previews/planner-base.js').PlannerBaseVerifier | null;
  issueStateWriter: IssueStateWriter | null;
  // The GitHub label queue that replaces aiur dispatch until V1 (#3428); null when `OGM_WORK_RUNNER=aiur`.
  workRunner: import('@ogm/contracts').WorkRunner | null;
  /** Whether a worker on this host is still at a ticket, by its run logs; null without them. */
  workerBusy: ((ref: import('@ogm/contracts').WorkRef) => Promise<boolean>) | null;
  /** When a ticket's worker last did something, by its run logs on this host; null without them. */
  workerActiveAt: ((ref: import('@ogm/contracts').WorkRef) => Promise<string | undefined>) | null;
  // Swaps a ticket's `phase:`/`model:` labels when the creator approves its rung from a review card (#1124).
  fidelityWriter: Pick<import('../review-rounds/issues.js').ReviewIssues, 'setFidelity'> | null;
  // Sets the `model:` labels a creator picks for one ticket in its chat's Ticket tab (#2158).
  ticketModelWriter: import('../review-rounds/issues.js').ReviewIssues['setModel'] | null;
  /** Whether the API's GitHub identity can read the repository's issues. */
  reviewRepoReadable: ((repo: string) => Promise<boolean>) | null;
  /** Whether the builder bot account may push to the repository. */
  botCanWrite: ((repo: string) => Promise<boolean>) | null;
  /** The bot account accepts its invitation to a repository; false when it has none. */
  acceptBotInvitation: ((repo: string) => Promise<boolean>) | null;
  reviewHold: ((repo: string, ticket: string) => Promise<boolean>) | null;
  reviewLabels: ((repo: string, ticket: string) => Promise<string[]>) | null;
  reviewProofRequired: ((repo: string, ticket: string) => Promise<boolean>) | null;
  // Provider readings for Energy (#1217); null leaves them out (tests, or no host to read).
  energyReadings: import('../energy/providers.js').ProviderReadings | null;
  // The production deploy log `deploy.sh` appends to (#1219); null leaves Netlify unknown.
  energyNetlifyLog: string | null;
  /** Where an emergency stop reaches past the API; null outside the studio (#3721). */
  costStops: import('../costs/sync.js').CostStopSeams | null;
  /** Where this host's worker launcher reads how new tasks get their agent; null outside the studio (#5123). */
  agentRulesFile: string | null;
}

export function createRegistry(): Registry {
  return {
    principalResolvers: [],
    gameResolver: null,
    repoProvisioner: null,
    creationRetryDelaysMs: null,
    draftScopeAssistant: null,
    githubInstallations: null,
    mailSender: null,
    userDirectory: null,
    ticketJobResolver: null,
    chatJobs: null,
    aiurClientFor: null,
    coreAiurClient: null,
    coreAiurClients: [],
    workerWorkpad: null,
    workerTitle: null,
    trackerTickets: null,
    trackerTicket: null,
    openPulls: null,
    reviewEpisode: null,
    ticketConversation: null,
    plannerBaseVerifier: null,
    issueStateWriter: null,
    workRunner: null,
    workerBusy: null,
    workerActiveAt: null,
    fidelityWriter: null,
    ticketModelWriter: null,
    reviewRepoReadable: null,
    botCanWrite: null,
    acceptBotInvitation: null,
    reviewHold: null,
    reviewLabels: null,
    reviewProofRequired: null,
    energyReadings: null,
    energyNetlifyLog: null,
    costStops: null,
    agentRulesFile: null,
  };
}

// `null` until a game resolver is registered; callers answer 403 `game_unresolved`.
export async function resolveGame(registry: Registry, gameId: string): Promise<GameInfo | null> {
  return registry.gameResolver ? registry.gameResolver(gameId) : null;
}
