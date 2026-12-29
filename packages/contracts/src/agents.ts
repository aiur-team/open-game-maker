import { z } from 'zod';

import { IsoTime } from './api.js';
import { StableIdSchema } from './design-log.js';

// An agent on somebody's computer acts for that user with a credential of its own (#4691). It signs in the way
// RFC 8628 describes: it starts, shows its person a code and a link, and asks again until they approve.

/** What an agent may do. `read` is always given; the others are what the user ticks at approval. */
export const AGENT_SCOPES = ['read', 'make', 'publish', 'share', 'admin'] as const;
export const AgentScopeSchema = z.enum(AGENT_SCOPES);
export const AgentScopesSchema = z.array(AgentScopeSchema).max(AGENT_SCOPES.length);

/** One order, no doubles, and always `read`. */
export const agentScopes = (scopes: readonly AgentScope[]): AgentScope[] =>
  AGENT_SCOPES.filter((scope) => scope === 'read' || scopes.includes(scope));

/** Ticked on the approval page when the agent asks for them. The rest is off until the user ticks it. */
export const AGENT_DEFAULT_SCOPES: readonly AgentScope[] = ['read', 'make'];

/** A sign-in that nobody approves ends after this time; an agent ends after this long without use. */
export const AGENT_SIGN_IN_TTL_SEC = 600;
export const AGENT_IDLE_DAYS = 30;

export const AgentIdSchema = StableIdSchema.regex(/^agt_/u);
export const AGENT_TOKEN_PREFIX = 'oga1.';
export const AgentTokenSchema = z.string().regex(/^oga1\.agt_[0-7][0-9A-HJKMNP-TV-Z]{25}\.[A-Za-z0-9_-]{43}$/u);
const DeviceCodeSchema = z.string().regex(/^ogs1\.[A-Za-z0-9_-]{43}$/u);

/**
 * The code that both the agent and the approval page show. No vowels, so that it spells no word, and nothing that is
 * mistaken for a digit. 20 to the power of 8 codes.
 */
export const AGENT_USER_CODE_ALPHABET = 'BCDFGHJKLMNPQRSTVWXZ';
export const AgentUserCodeSchema = z.string().regex(/^[BCDFGHJKLMNPQRSTVWXZ]{4}-[BCDFGHJKLMNPQRSTVWXZ]{4}$/u);

/** The code that somebody typed, with or without its dash, or nothing when it cannot be one. */
export function readAgentUserCode(typed: string): string | undefined {
  const plain = typed.replace(/[\s\p{Pd}]+/gu, '').toUpperCase();
  return AgentUserCodeSchema.safeParse(`${plain.slice(0, 4)}-${plain.slice(4)}`).data;
}

// The agent names itself, so the page quotes these. Control, format and bidirectional characters and line separators
// could make one name read as another text on that page.
const ReportedNameSchema = z
  .string()
  .trim()
  .min(1)
  .max(60)
  .regex(/^[^\p{C}\p{Zl}\p{Zp}]+$/u);

export const AgentSignInRequestSchema = z.strictObject({
  clientName: ReportedNameSchema,
  machineName: ReportedNameSchema,
  scopes: AgentScopesSchema,
});
export const AgentSignInResponseSchema = z.strictObject({
  deviceCode: DeviceCodeSchema,
  userCode: AgentUserCodeSchema,
  verificationUri: z.url(),
  verificationUriComplete: z.url(),
  /** Seconds. */
  expiresIn: z.number().int().positive(),
  /** Seconds to wait between two polls; `slow_down` asks for five more. */
  interval: z.number().int().positive(),
});

export const AgentTokenRequestSchema = z.strictObject({ deviceCode: z.string().min(1).max(200) });
export const AgentTokenResponseSchema = z.strictObject({
  token: AgentTokenSchema,
  agentId: AgentIdSchema,
  scopes: AgentScopesSchema,
  expiresAt: IsoTime,
});
/** The `error` of a 400 from the poll. Only the first two mean that the agent asks again. */
export const AGENT_POLL_ERRORS = [
  'authorization_pending',
  'slow_down',
  'access_denied',
  'expired_token',
  'invalid_grant',
] as const;
export type AgentPollError = (typeof AGENT_POLL_ERRORS)[number];

/** The `error` of a 401 for a credential that ended, expired or never was one: sign in again. */
export const AGENT_CREDENTIAL_INVALID = 'agent_credential_invalid';
/** The `error` of a 403: the route is closed to agents, or the owner did not give the scope in `details.scope`. */
export const AGENT_ROUTE_CLOSED = 'agent_route_closed';
export const AGENT_SCOPE_MISSING = 'agent_scope_missing';

/** What the approval page shows about a waiting sign-in. */
export const AgentSignInDetailsSchema = z.strictObject({
  userCode: AgentUserCodeSchema,
  clientName: ReportedNameSchema,
  machineName: ReportedNameSchema,
  scopes: AgentScopesSchema,
  expiresAt: IsoTime,
});
/** The scopes that stay ticked. The server drops any that the agent did not ask for. */
export const AgentApproveRequestSchema = z.strictObject({ scopes: AgentScopesSchema });

export const AgentSummarySchema = z.strictObject({
  agentId: AgentIdSchema,
  clientName: ReportedNameSchema,
  machineName: ReportedNameSchema,
  scopes: AgentScopesSchema,
  createdAt: IsoTime,
  lastSeenAt: IsoTime,
  expiresAt: IsoTime,
});
export const AgentListResponseSchema = z.strictObject({ agents: z.array(AgentSummarySchema) });

/** `GET /me/agent`: who the agent acts for and what it may do now, read fresh on each request. */
export const AgentSelfResponseSchema = z.strictObject({
  agentId: AgentIdSchema,
  displayName: z.string().min(1),
  /** The role it acts with: without the `admin` scope an administrator's agent reads `maker`. */
  role: z.enum(['player', 'maker', 'maintainer', 'admin']),
  scopes: AgentScopesSchema,
  expiresAt: IsoTime,
  games: z.array(
    z.strictObject({
      id: z.string().min(1),
      slug: z.string().min(1),
      title: z.string(),
      abilities: z.array(z.enum(['play', 'edit', 'publish'])),
    }),
  ),
});

export type AgentScope = z.infer<typeof AgentScopeSchema>;
export type AgentSignInRequest = z.infer<typeof AgentSignInRequestSchema>;
export type AgentSignInResponse = z.infer<typeof AgentSignInResponseSchema>;
export type AgentTokenRequest = z.infer<typeof AgentTokenRequestSchema>;
export type AgentTokenResponse = z.infer<typeof AgentTokenResponseSchema>;
export type AgentSignInDetails = z.infer<typeof AgentSignInDetailsSchema>;
export type AgentApproveRequest = z.infer<typeof AgentApproveRequestSchema>;
export type AgentSummary = z.infer<typeof AgentSummarySchema>;
export type AgentListResponse = z.infer<typeof AgentListResponseSchema>;
export type AgentSelfResponse = z.infer<typeof AgentSelfResponseSchema>;

// Paths under `/api/v1`.
export const agentSignInsPath = '/agents/sign-ins';
export const agentTokenPath = '/agents/token';
export const agentSelfPath = '/me/agent';
export const agentSignInPath = (userCode: string, answer?: 'approve' | 'refuse') =>
  `${agentSignInsPath}/${encodeURIComponent(userCode)}${answer ? `/${answer}` : ''}`;
export const agentsPath = (agentId?: string) =>
  agentId === undefined ? '/me/agents' : `/me/agents/${encodeURIComponent(agentId)}`;

export const agentsSchemas = {
  'agents.sign-in.request.v1': AgentSignInRequestSchema,
  'agents.sign-in.response.v1': AgentSignInResponseSchema,
  'agents.token.request.v1': AgentTokenRequestSchema,
  'agents.token.response.v1': AgentTokenResponseSchema,
  'agents.self.v1': AgentSelfResponseSchema,
} satisfies Record<string, z.ZodType>;
