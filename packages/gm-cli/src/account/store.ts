import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, linkSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { delimiter, dirname, join } from 'node:path';

import { ConfigError, loadEnv } from '@ogm/config';
import { AgentSignInResponseSchema, AgentTokenSchema } from '@ogm/contracts/agents';
import { z } from 'zod';

import { UsageError, type GmContext } from '../command.js';

// One sign-in for each user of a computer, which every agent there shares (#4693). The credential is in the system's
// keychain, or in a file only the user can read. A cloud service hands it over in the environment instead. Nothing here
// may put a credential in a message.

export type Credential = { app: string; token: string; from: 'computer' | 'environment' };
const PendingSchema = z.strictObject({
  app: z.url(),
  expiresAt: z.iso.datetime(),
  ...AgentSignInResponseSchema.pick({
    deviceCode: true,
    userCode: true,
    verificationUriComplete: true,
    interval: true,
  }).shape,
});
export type Pending = z.infer<typeof PendingSchema>;
/** Without a token, the keychain has it. */
const StoredSchema = z.strictObject({ v: z.literal(1), app: z.url(), token: AgentTokenSchema.optional() });

const fileOf = (ctx: GmContext, name: string) => join(ctx.home ?? homedir(), '.config', 'ogm', 'agent', name);
const credentialFile = (ctx: GmContext) => fileOf(ctx, 'credential.json');
const pendingFile = (ctx: GmContext, cloud: boolean) => fileOf(ctx, cloud ? 'cloud-sign-in.json' : 'sign-in.json');

function onFile<T>(path: string, action: () => T): T {
  try {
    return action();
  } catch (error) {
    const { code } = error as NodeJS.ErrnoException;
    if (!code) throw error;
    throw new UsageError(`cannot use ${path} (${code})`, 'make that folder readable and writable for you alone');
  }
}

function read<T>(path: string, schema: z.ZodType<T>): T | undefined {
  if (!existsSync(path)) return undefined;
  const text = onFile(path, () => readFileSync(path, 'utf8'));
  try {
    return schema.parse(JSON.parse(text));
  } catch {
    return undefined;
  }
}

/** Other agents see the whole file or none. With `keep`, a file that is there already stays. */
function write(path: string, value: unknown, keep = false): void {
  onFile(path, () => {
    mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
    const next = `${path}.${randomBytes(6).toString('hex')}`;
    try {
      writeFileSync(next, `${JSON.stringify(value)}\n`, { mode: 0o600, flag: 'wx' });
      if (keep) linkSync(next, path);
      else renameSync(next, path);
    } catch (error) {
      if (!keep || (error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
    } finally {
      rmSync(next, { force: true });
    }
  });
}

const remove = (path: string) => onFile(path, () => rmSync(path, { force: true }));

const ITEM = { service: 'open-game-maker', account: 'agent' };

/** Runs the system's keychain tool, whose arguments never hold the credential: other users can read those. */
function keychain(ctx: GmContext, action: 'get' | 'set' | 'delete', token = ''): string | undefined {
  const { service, account } = ITEM;
  const mac = process.platform === 'darwin';
  const name = mac ? 'security' : 'secret-tool';
  const folder = (ctx.env?.PATH ?? '').split(delimiter).find((path) => path && existsSync(join(path, name)));
  if (!folder) return undefined;
  const args = mac
    ? {
        get: ['find-generic-password', '-s', service, '-a', account, '-w'],
        set: ['-i'],
        delete: ['delete-generic-password', '-s', service, '-a', account],
      }
    : {
        get: ['lookup', 'service', service, 'account', account],
        set: ['store', '--label=Open Game Maker', 'service', service, 'account', account],
        delete: ['clear', 'service', service, 'account', account],
      };
  const input = mac ? `add-generic-password -U -s ${service} -a ${account} -w ${token}\n` : token;
  /* A locked keychain may ask on a screen nobody looks at. */
  const result = spawnSync(join(folder, name), args[action], {
    env: ctx.env as NodeJS.ProcessEnv,
    input: action === 'set' ? input : '',
    encoding: 'utf8',
    timeout: 20_000,
  });
  return result.status === 0 ? result.stdout.trim() : undefined;
}

function fromEnvironment(ctx: GmContext): Credential | undefined {
  if (!ctx.env?.OGM_AGENT_TOKEN) return undefined;
  const fix = 'set both as gm login --for-cloud printed them';
  let app: string | undefined;
  try {
    app = loadEnv('gm login', { OGM_APP_ORIGIN: { kind: 'url', required: false } }, ctx.env).OGM_APP_ORIGIN;
  } catch (error) {
    if (error instanceof ConfigError) throw new UsageError(error.message, fix);
    throw error;
  }
  if (!app) throw new UsageError('OGM_AGENT_TOKEN is set without OGM_APP_ORIGIN, the address of the app', fix);
  const token = AgentTokenSchema.safeParse(ctx.env.OGM_AGENT_TOKEN.trim());
  if (!token.success) throw new UsageError('OGM_AGENT_TOKEN is not a whole token', fix);
  return { app: appOrigin(app), token: token.data, from: 'environment' };
}

/** The app that an address belongs to. The credential goes there, so only over a safe connection. */
export function appOrigin(address: string): string {
  const url = URL.canParse(address) ? new URL(address) : undefined;
  const local = url?.protocol === 'http:' && ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname);
  if (url?.protocol !== 'https:' && !local)
    throw new UsageError('the address of the app must start with https://', 'gm login --app https://<the app>');
  return url!.origin;
}

/** The app this computer is signed in at, as far as is known without asking anybody. */
export const signedInApp = (ctx: GmContext): string | undefined =>
  ctx.env?.OGM_AGENT_TOKEN ? ctx.env.OGM_APP_ORIGIN : read(credentialFile(ctx), StoredSchema)?.app;

export function readCredential(ctx: GmContext): Credential | undefined {
  const given = fromEnvironment(ctx);
  if (given) return given;
  const stored = read(credentialFile(ctx), StoredSchema);
  if (!stored) return undefined;
  const token = stored.token ?? AgentTokenSchema.safeParse(keychain(ctx, 'get')).data;
  if (!token)
    throw new UsageError(
      `the sign-in at ${stored.app} is in the system keychain, which cannot be read here`,
      `unlock the keychain, or gm logout and then gm login --app ${stored.app}`,
    );
  return { app: stored.app, token, from: 'computer' };
}

export function saveCredential(ctx: GmContext, app: string, token: string): void {
  keychain(ctx, 'set', token);
  const kept = keychain(ctx, 'get') === token;
  write(credentialFile(ctx), { v: 1, app, ...(kept ? {} : { token }) });
}

export function forgetCredential(ctx: GmContext): void {
  if (!read(credentialFile(ctx), StoredSchema)?.token) keychain(ctx, 'delete');
  remove(credentialFile(ctx));
}

export const readPending = (ctx: GmContext, cloud: boolean) => read(pendingFile(ctx, cloud), PendingSchema);

/** Keeps a started sign-in for `--wait`. When another agent started one at the same time, that one counts. */
export function savePending(ctx: GmContext, cloud: boolean, pending: Pending): Pending {
  write(pendingFile(ctx, cloud), pending, true);
  return readPending(ctx, cloud) ?? pending;
}

export const forgetPending = (ctx: GmContext, cloud: boolean) => remove(pendingFile(ctx, cloud));
