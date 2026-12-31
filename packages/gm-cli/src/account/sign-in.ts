import { hostname } from 'node:os';
import { setTimeout as pause } from 'node:timers/promises';

import {
  agentSelfPath,
  AgentSelfResponseSchema,
  agentSignInsPath,
  AgentSignInResponseSchema,
  agentTokenPath,
  AgentTokenResponseSchema,
  type AgentSelfResponse,
} from '@ogm/contracts/agents';

import { CommandError, EXIT, UsageError, type GmContext } from '../command.js';
import { RequestUncertain } from '../publish-request.js';
import { appRequest, errorOf, requestAs, SignInEnded, type Answer } from './client.js';
import {
  appOrigin,
  forgetCredential,
  forgetPending,
  readCredential,
  readPending,
  saveCredential,
  savePending,
  type Credential,
  type Pending,
} from './store.js';

export type LoginOptions = { sleep?: (ms: number) => Promise<unknown> };

/** Names come from people; a control character in one could rewrite what a terminal shows. */
export const plain = (text: string) => text.replace(/[\p{C}\p{Zl}\p{Zp}]/gu, '');
const machineName = () => plain(hostname()).trim().slice(0, 60) || 'a computer';
const notOurs = (app: string, { status }: Answer) =>
  new CommandError(`${app} did not answer as an Open Game Maker app does (HTTP ${status}); is the address right?`);

export async function whoIs(credential: Credential): Promise<AgentSelfResponse> {
  const answer = await requestAs(credential, agentSelfPath);
  const self = AgentSelfResponseSchema.safeParse(answer.body);
  if (answer.status !== 200 || !self.success) throw notOurs(credential.app, answer);
  return self.data;
}

export function saySignedIn(
  ctx: GmContext,
  { app, from }: Credential,
  { displayName }: AgentSelfResponse,
  already = false,
) {
  if (ctx.json) return ctx.out(JSON.stringify({ signedIn: true, app, displayName }));
  const shared = from === 'computer' ? '; every agent on this computer shares it' : '';
  ctx.out(`${already ? 'already ' : ''}signed in at ${app} as ${plain(displayName)}${shared}`);
}

/** The sign-in that works already, if there is one. One that ended on this computer makes room for the next. */
export async function working(ctx: GmContext, credential: Credential): Promise<AgentSelfResponse | undefined> {
  try {
    return await whoIs(credential);
  } catch (error) {
    if (!(error instanceof SignInEnded) || credential.from === 'environment') throw error;
    forgetCredential(ctx);
    return undefined;
  }
}

async function start(ctx: GmContext, cloud: boolean, address: string | undefined): Promise<number> {
  const asked = address === undefined ? undefined : appOrigin(address);
  const current = readCredentialFor(ctx, cloud);
  if (current && !cloud) {
    if (asked && asked !== current.app)
      throw new UsageError(`this computer is signed in at ${current.app}`, 'gm logout, then gm login again');
    const self = await working(ctx, current);
    if (self) {
      saySignedIn(ctx, current, self, true);
      return EXIT.ok;
    }
  }
  const waiting = readPending(ctx, cloud);
  const app = asked ?? current?.app ?? waiting?.app ?? (ctx.env?.OGM_APP_ORIGIN && appOrigin(ctx.env.OGM_APP_ORIGIN));
  if (!app)
    throw new UsageError(
      'which app? gm needs its address the first time',
      `gm login --app <the address of the app>${cloud ? ' --for-cloud' : ''}`,
    );
  const reuse = waiting && waiting.app === app && Date.parse(waiting.expiresAt) > Date.now();
  show(ctx, cloud, reuse ? waiting : await begin(ctx, cloud, app));
  return EXIT.ok;
}

/** A cloud token needs only the address, so a keychain that is locked must not stop it. */
function readCredentialFor(ctx: GmContext, cloud: boolean): Credential | undefined {
  if (!cloud) return readCredential(ctx);
  try {
    return readCredential(ctx);
  } catch {
    return undefined;
  }
}

async function begin(ctx: GmContext, cloud: boolean, app: string): Promise<Pending> {
  const answer = await appRequest(app, agentSignInsPath, {
    body: { clientName: 'Game Maker command line', machineName: cloud ? 'a cloud service' : machineName() },
  });
  if (answer.status === 429)
    throw new CommandError(`${app} has had too many sign-ins from this network; try again in an hour`);
  const started = AgentSignInResponseSchema.safeParse(answer.body);
  if (answer.status !== 201 || !started.success) throw notOurs(app, answer);
  const { deviceCode, userCode, verificationUriComplete, interval, expiresIn } = started.data;
  forgetPending(ctx, cloud);
  return savePending(ctx, cloud, {
    app,
    deviceCode,
    userCode,
    verificationUriComplete: new URL(verificationUriComplete).href,
    interval,
    expiresAt: new Date(Date.now() + expiresIn * 1000).toISOString(),
  });
}

const command = (cloud: boolean) => `gm login${cloud ? ' --for-cloud' : ''}`;

function show(ctx: GmContext, cloud: boolean, pending: Pending): void {
  const { userCode: code, verificationUriComplete: link, expiresAt } = pending;
  const next = `${command(cloud)} --wait`;
  if (ctx.json) return ctx.out(JSON.stringify({ signedIn: false, link, code, expiresAt, next }));
  const minutes = Math.max(1, Math.round((Date.parse(expiresAt) - Date.now()) / 60_000));
  ctx.out(`open this link on any device, sign in and approve, within ${minutes} minutes: ${link}`);
  ctx.out(`the page must show the code ${code}`);
  ctx.out(`then: ${next}`);
}

const ENDS: Record<string, string> = {
  access_denied: 'the sign-in was refused in the app',
  expired_token: 'nobody approved the sign-in in time',
  invalid_grant: 'this sign-in was already used',
};

/** Asks until the person answered. Several agents may wait for the same sign-in; one of them gets the credential. */
async function finish(ctx: GmContext, cloud: boolean, sleep: (ms: number) => Promise<unknown>): Promise<number> {
  const pending = readPending(ctx, cloud);
  if (!pending) return finishedElsewhere(ctx, cloud);
  let seconds = pending.interval;
  const ours = () => readPending(ctx, cloud)?.deviceCode === pending.deviceCode;
  for (;;) {
    const answer = await appRequest(pending.app, agentTokenPath, { body: { deviceCode: pending.deviceCode } }).catch(
      (error: unknown) => {
        /* An app that restarts is asked again, for as long as the link works. */
        if (!(error instanceof RequestUncertain) || Date.parse(pending.expiresAt) < Date.now()) throw error;
        return { status: 503, body: undefined };
      },
    );
    if (answer.status === 200) return keep(ctx, cloud, pending, answer);
    const error = errorOf(answer) ?? '';
    if (Object.hasOwn(ENDS, error)) {
      /* The agent that got the credential may still be storing it. */
      if (error === 'invalid_grant') await sleep(1000);
      if (!ours()) return finishedElsewhere(ctx, cloud);
      forgetPending(ctx, cloud);
      throw new UsageError(ENDS[error]!, command(cloud));
    }
    if (error === 'slow_down') seconds += 5;
    else if (error !== 'authorization_pending' && Date.parse(pending.expiresAt) < Date.now())
      throw notOurs(pending.app, answer);
    await sleep(seconds * 1000);
    if (!ours()) return finishedElsewhere(ctx, cloud);
  }
}

async function finishedElsewhere(ctx: GmContext, cloud: boolean): Promise<number> {
  const credential = cloud ? undefined : readCredential(ctx);
  if (!credential) throw new UsageError('no sign-in is waiting', command(cloud));
  saySignedIn(ctx, credential, await whoIs(credential));
  return EXIT.ok;
}

async function keep(ctx: GmContext, cloud: boolean, { app }: Pending, answer: Answer): Promise<number> {
  const given = AgentTokenResponseSchema.safeParse(answer.body);
  if (!given.success) throw notOurs(app, answer);
  const { token } = given.data;
  if (cloud) {
    forgetPending(ctx, cloud);
    showCloudToken(ctx, app, token);
    return EXIT.ok;
  }
  const credential: Credential = { app, token, from: 'computer' };
  try {
    saveCredential(ctx, app, token);
  } catch (error) {
    /* Nobody could use or end it from here, so it must not stay valid. */
    await requestAs(credential, agentSelfPath, { method: 'DELETE' }).catch(() => undefined);
    throw error;
  }
  forgetPending(ctx, cloud);
  saySignedIn(ctx, credential, await whoIs(credential));
  return EXIT.ok;
}

/** The one place that prints a credential, once. */
function showCloudToken(ctx: GmContext, app: string, token: string): void {
  const { host } = new URL(app);
  const settings = `${app}/settings/agents`;
  if (ctx.json)
    return ctx.out(JSON.stringify({ OGM_APP_ORIGIN: app, OGM_AGENT_TOKEN: token, allowHost: host, settings }));
  ctx.out('put these two in the settings of the cloud service, the token as a secret and in no file or repository:');
  ctx.out(`OGM_APP_ORIGIN=${app}`);
  ctx.out(`OGM_AGENT_TOKEN=${token}`);
  ctx.out('the token is not shown again and not kept here');
  ctx.out(`the service must allow connections to ${host}`);
  ctx.out(`it is listed, and can be ended, at ${settings}`);
}

export async function login(
  ctx: GmContext,
  flags: Record<string, unknown>,
  { sleep = pause }: LoginOptions = {},
): Promise<number> {
  const cloud = flags['for-cloud'] === true;
  if (flags.wait === true) return finish(ctx, cloud, sleep);
  return start(ctx, cloud, typeof flags.app === 'string' ? flags.app : undefined);
}

export async function logout(ctx: GmContext): Promise<number> {
  let credential: Credential | undefined;
  try {
    credential = readCredential(ctx);
  } catch (error) {
    if (!(error instanceof UsageError) || ctx.env?.OGM_AGENT_TOKEN) throw error;
    forgetCredential(ctx);
    ctx.out(`forgotten on this computer, but ${error.cause}; end it in the app, in Settings > Agents`);
    return EXIT.ok;
  }
  if (!credential) {
    ctx.out('not signed in');
    return EXIT.ok;
  }
  const { app, from } = credential;
  if (from === 'environment')
    throw new UsageError(
      'this sign-in comes from OGM_AGENT_TOKEN, which other cloud machines may share',
      `end it at ${app}/settings/agents`,
    );
  try {
    const answer = await requestAs(credential, agentSelfPath, { method: 'DELETE' });
    if (answer.status !== 204) throw notOurs(app, answer);
  } catch (error) {
    if (!(error instanceof SignInEnded)) throw error;
  }
  forgetCredential(ctx);
  ctx.out(`signed out at ${app}, for every agent on this computer`);
  return EXIT.ok;
}
