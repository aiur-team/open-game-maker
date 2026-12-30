import { UPLOAD_TIME_MS } from '@ogm/contracts';
import { AGENT_CREDENTIAL_INVALID, AGENT_ROUTE_CLOSED } from '@ogm/contracts/agents';

import { Agent } from 'undici';

import { CommandError, UsageError, type GmContext } from '../command.js';
import { request } from '../publish-request.js';
import { readCredential, type Credential } from './store.js';

export type Answer = { status: number; body: unknown };
type Call = {
  method?: string;
  body?: unknown;
  /** A file instead of a JSON body. */
  file?: { bytes: Uint8Array; type: string; name: string };
  headers?: Record<string, string>;
  /** For an answer that takes longer than most. */
  timeoutMs?: number;
};

/** Node's `fetch` gives up after 300 seconds without an answer, also while it still sends (#4698). */
const FETCH_LIMIT_MS = 300_000;
let patient: Agent | undefined;
const patience = (timeoutMs = 0): { dispatcher?: Agent } =>
  timeoutMs > FETCH_LIMIT_MS
    ? { dispatcher: (patient ??= new Agent({ headersTimeout: UPLOAD_TIME_MS, bodyTimeout: UPLOAD_TIME_MS })) }
    : {};

/** The `error` that an answer of the app names. */
export const errorOf = ({ body }: Answer): string | undefined => {
  const error = (body as { error?: unknown } | null | undefined)?.error;
  return typeof error === 'string' ? error : undefined;
};

/** One request to an app, with a credential or without. It follows no redirect, so the credential stays with the app. */
export async function appRequest(app: string, path: string, call: Call = {}, token?: string): Promise<Answer> {
  const init: RequestInit & { dispatcher?: Agent } = {
    ...patience(call.timeoutMs),
    method: call.method ?? (call.body === undefined && !call.file ? 'GET' : 'POST'),
    headers: {
      ...call.headers,
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      ...(call.body === undefined ? {} : { 'content-type': 'application/json' }),
      ...(call.file ? { 'content-type': call.file.type, 'x-file-name': encodeURIComponent(call.file.name) } : {}),
    },
    ...(call.body === undefined ? {} : { body: JSON.stringify(call.body) }),
    ...(call.file ? { body: Buffer.from(call.file.bytes) } : {}),
    redirect: 'error',
    signal: AbortSignal.timeout(call.timeoutMs ?? 30_000),
  };
  const answer = await request(`${app}/api/v1${path}`, init);
  let body: unknown;
  try {
    body = JSON.parse(answer.body);
  } catch {
    body = undefined;
  }
  const result = { status: answer.status, body };
  if (errorOf(result) === 'agent_sign_in_off')
    throw new CommandError(`${app} does not let agents sign in yet; whoever runs it can turn that on`);
  return result;
}

/** A request with a given credential; one that ended is refused with the command that fixes it. */
export async function requestAs({ app, token, from }: Credential, path: string, call?: Call): Promise<Answer> {
  const answer = await appRequest(app, path, call, token);
  if (answer.status === 401 && errorOf(answer) === AGENT_CREDENTIAL_INVALID)
    throw new SignInEnded(
      `the sign-in at ${app} ended or expired`,
      from === 'computer' ? 'gm login' : `gm login --for-cloud --app ${app}, then replace the secret OGM_AGENT_TOKEN`,
    );
  if (answer.status === 403 && errorOf(answer) === AGENT_ROUTE_CLOSED)
    throw new CommandError(`only the account's owner themselves can do this, in the app at ${app}`);
  return answer;
}

export class SignInEnded extends UsageError {}

/**
 * The one way `gm` reaches the app as the signed-in user, with exactly their rights; each use renews the sign-in. A
 * studio's internal token is another way in, which the studio's commands name; it never stands in for a sign-in here.
 */
export async function userRequest(ctx: GmContext, path: string, call?: Call): Promise<Answer> {
  return requestAs(requireCredential(ctx), path, call);
}

export function requireCredential(ctx: GmContext): Credential {
  const credential = readCredential(ctx);
  if (!credential) throw new UsageError('not signed in to Open Game Maker', 'gm login --app <the address of the app>');
  return credential;
}
