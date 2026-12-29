import { z } from 'zod';

import { IsoTime } from './api.js';
import { StableIdSchema } from './design-log.js';

// An agent on somebody's computer acts for that user with a credential of its own (#4691). It has exactly its owner's
// access, except to the account itself: sign-in methods, passkeys, devices and agents. It signs in the way
// RFC 8628 describes: it starts, shows its person a code and a link, and asks again until they approve.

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
  expiresAt: IsoTime,
});

/**
 * An access key is the same credential, made by the person in the app and pasted to an agent (#4768). `clientName` is the
 * name that the person gave it.
 */
export const AgentKeyRequestSchema = z.strictObject({ name: ReportedNameSchema });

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
/** The `error` of a 403: this route is for the person themselves, never for their agent. */
export const AGENT_ROUTE_CLOSED = 'agent_route_closed';

/** What the approval page shows about a waiting sign-in. */
export const AgentSignInDetailsSchema = z.strictObject({
  userCode: AgentUserCodeSchema,
  clientName: ReportedNameSchema,
  machineName: ReportedNameSchema,
  /** When the agent asked: a request that is not from just now is one that the person did not start. */
  createdAt: IsoTime,
  expiresAt: IsoTime,
});
export const AgentSummarySchema = z.strictObject({
  agentId: AgentIdSchema,
  clientName: ReportedNameSchema,
  machineName: ReportedNameSchema,
  /** Set by the server. The names are the agent's own words and say nothing about this. */
  kind: z.enum(['sign-in', 'key']),
  createdAt: IsoTime,
  lastSeenAt: IsoTime,
  expiresAt: IsoTime,
});
export const AgentListResponseSchema = z.strictObject({ agents: z.array(AgentSummarySchema) });

/** `GET /me/agent`: who the agent acts for and what it may do now, read fresh on each request. */
export const AgentSelfResponseSchema = z.strictObject({
  agentId: AgentIdSchema,
  displayName: z.string().min(1),
  role: z.enum(['player', 'maker', 'maintainer', 'admin']),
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

export type AgentSignInRequest = z.infer<typeof AgentSignInRequestSchema>;
export type AgentSignInResponse = z.infer<typeof AgentSignInResponseSchema>;
export type AgentTokenRequest = z.infer<typeof AgentTokenRequestSchema>;
export type AgentTokenResponse = z.infer<typeof AgentTokenResponseSchema>;
export type AgentKeyRequest = z.infer<typeof AgentKeyRequestSchema>;
export type AgentSignInDetails = z.infer<typeof AgentSignInDetailsSchema>;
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
  'agents.key.request.v1': AgentKeyRequestSchema,
  'agents.self.v1': AgentSelfResponseSchema,
} satisfies Record<string, z.ZodType>;
