import { spawnSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { parseEnv } from 'node:util';

import { qaAppOrigin } from './qa-app-origin.ts';

export const roles = ['player', 'maker', 'admin'] as const;
export type HealthRole = (typeof roles)[number];
export const devices = ['iphone', 'android'] as const;
export type HealthKey = { game: string; build: string; release: string; role: string; device: string };
export type HealthDeployment = { identity: string; generation: string };
export type HealthResult = {
  status: 'passed' | 'failed' | 'skipped' | 'no-access';
  checkedAt: number;
  sessionHash?: string;
  provisioned?: string;
  details?: string;
  releasePending?: boolean;
  releaseConfirmed?: boolean;
  releaseEvidence?: string[];
};

const envDir = () => process.env.OGM_ENV_DIR || join(homedir(), '.config/ogm/env');

function readEnv(name: string): NodeJS.Dict<string> {
  try {
    return parseEnv(readFileSync(join(envDir(), name), 'utf8'));
  } catch {
    return {};
  }
}

/** The account that opens a game in this role. `gm qa health-check` reads a game's own session before the shared one. */
export function sessionEmail(game: string, role: HealthRole): string | undefined {
  const own = `qa-health-${role}-${game}.env`;
  const file = existsSync(join(envDir(), own)) ? own : `qa-health-${role}.env`;
  return readEnv(file).OGM_QA_SESSION_EMAIL?.toLowerCase();
}

/** Private games that every signed-in account may play, as the API reads them (services/api/src/games/member-games.ts). */
export function memberGames(): string[] {
  const ids = process.env.OGM_MEMBER_GAMES ?? readEnv('api.env').OGM_MEMBER_GAMES ?? '';
  return ids.split(/[\s,]+/u).filter(Boolean);
}

export function healthHolds(): string[] {
  const holds = (process.env.OGM_QA_HEALTH_HOLDS ?? readEnv('qa-hook.env').OGM_QA_HEALTH_HOLDS ?? '')
    .split(/[\s,]+/u)
    .filter(Boolean);
  if (holds.some((hold) => !/^[A-Za-z0-9_-]+$/u.test(hold))) throw new Error('invalid health hold');
  return holds;
}

export async function healthIdentity(): Promise<string> {
  const command = process.env.OGM_QA_HEALTH_IDENTITY_CMD;
  if (command) {
    const result = spawnSync(command, [], { encoding: 'utf8', timeout: 20_000 });
    if (result.error || result.status !== 0) throw new Error('health deployment identity unavailable');
    return validIdentity(result.stdout.trim());
  }
  const origin = qaAppOrigin({ ...process.env, OGM_QA_ALLOW_PUBLIC: undefined });
  const port = process.env.OGM_GAMES_PORT || readEnv('games.env').OGM_GAMES_PORT;
  if (!port || !/^\d{1,5}$/u.test(port) || Number(port) < 1 || Number(port) > 65535)
    throw new Error('games host port unavailable');
  const apiPort = process.env.OGM_API_PORT || readEnv('api.env').OGM_API_PORT;
  if (!apiPort || !/^\d{1,5}$/u.test(apiPort) || Number(apiPort) < 1 || Number(apiPort) > 65535)
    throw new Error('API port unavailable');
  // A browser run blocks this process for minutes, and a kept-alive socket the server closed meanwhile fails the next
  // request ("other side closed"). So every request opens its own.
  const headers = { 'cache-control': 'no-cache', connection: 'close' };
  const once = (url: string) => fetch(url, { redirect: 'error', headers, signal: AbortSignal.timeout(10_000) });
  const request = (url: string) => once(url).catch(() => once(url));
  const [app, host, api] = await Promise.all([
    request(`${origin}/ogm-build.json`),
    request(`http://127.0.0.1:${port}/healthz`),
    request(`http://127.0.0.1:${apiPort}/healthz`),
  ]);
  if (!app.ok || !host.ok || !api.ok) throw new Error('health deployment identity unavailable');
  const web = (await app.json()) as { sha?: unknown };
  const games = (await host.json()) as { service?: unknown; version?: unknown };
  const service = (await api.json()) as { service?: unknown; version?: unknown };
  if (games.service !== 'games-host') throw new Error('games host identity unavailable');
  if (service.service !== 'api') throw new Error('API identity unavailable');
  return validIdentity(`${web.sha} ${games.version} ${service.version}`);
}

/** An error's name, and the network's own code when a request failed: "TypeError" alone says nothing about it. */
export function failureName(error: unknown): string {
  const code = (error as { cause?: { code?: unknown } } | null)?.cause?.code;
  return `${error instanceof Error ? error.name : 'Error'}${typeof code === 'string' ? ` (${code})` : ''}`;
}

function validIdentity(value: string): string {
  if (!/^[0-9a-f]{40} [0-9a-f]{40} [0-9a-f]{40}$/u.test(value))
    throw new Error('health deployment identity unavailable');
  return value;
}

function hash(value: unknown): string {
  return createHash('sha256').update(JSON.stringify(value)).digest('hex');
}

function resultsDir(): string {
  return join(process.env.OGM_QA_ROOT || join(homedir(), '.local/state/ogm/qa'), 'game-health-results');
}

export async function healthDeploymentCurrent(expected: HealthDeployment): Promise<boolean> {
  const current = (): HealthDeployment => {
    const value = JSON.parse(readFileSync(join(resultsDir(), 'generation.json'), 'utf8')) as HealthDeployment;
    if (typeof value.identity !== 'string' || typeof value.generation !== 'string')
      throw new Error('health generation unavailable');
    return value;
  };
  const matches = (value: HealthDeployment) =>
    value.identity === expected.identity && value.generation === expected.generation;
  if (!matches(current()) || (await healthIdentity()) !== expected.identity) return false;
  return matches(current());
}

function sessionFiles(game: string, role: string, includeRevision = false): string {
  const paths = [join(envDir(), `qa-health-${role}-${game}.env`), join(envDir(), `qa-health-${role}.env`)];
  return paths
    .map((path) => {
      const stat = statSync(path, { throwIfNoEntry: false });
      if (!stat) return 'missing';
      let email: string | undefined;
      try {
        email = parseEnv(readFileSync(path, 'utf8')).OGM_QA_SESSION_EMAIL;
      } catch {}
      const revision = `${stat.mtimeMs}-${stat.ctimeMs}`;
      const identity = email && /^[^\s@]+@[^\s@]+$/u.test(email) ? hash(email.toLowerCase()) : revision;
      return `${stat.mode}-${includeRevision ? revision : identity}`;
    })
    .join(':');
}

export class HealthState {
  private readonly dir: string;
  private readonly identity: string;
  private readonly generation: string;
  constructor(identity: string, options: { readOnly?: boolean } = {}) {
    this.identity = identity;
    this.dir = resultsDir();
    if (options.readOnly) {
      const current = this.read<{ identity: string; generation: string }>(join(this.dir, 'generation.json'));
      if (current?.identity !== identity || !/^[0-9a-f-]{36}$/u.test(current.generation))
        throw new Error('health generation unavailable');
      this.generation = current.generation;
      return;
    }
    mkdirSync(this.dir, { recursive: true, mode: 0o700 });
    const script = `const fs = require('node:fs'), crypto = require('node:crypto');
      const [file, identity] = process.argv.slice(1);
      let old; try { old = JSON.parse(fs.readFileSync(file, 'utf8')); } catch {}
      if (old?.identity === identity && /^[0-9a-f-]{36}$/.test(old.generation)) {
        process.stdout.write(old.generation);
      } else {
        const generation = crypto.randomUUID(), tmp = file + '.' + crypto.randomUUID();
        fs.writeFileSync(tmp, JSON.stringify({ identity, generation }), { mode: 0o600 });
        fs.renameSync(tmp, file); process.stdout.write(generation);
      }`;
    const result = spawnSync(
      'flock',
      [
        '-x',
        join(this.dir, 'generation.lock'),
        process.execPath,
        '-e',
        script,
        join(this.dir, 'generation.json'),
        identity,
      ],
      { encoding: 'utf8', timeout: 10_000 },
    );
    if (result.error || result.status !== 0 || !/^[0-9a-f-]{36}$/u.test(result.stdout))
      throw new Error('health generation unavailable');
    this.generation = result.stdout;
  }

  private path(kind: string, key: unknown): string {
    return join(this.dir, `${kind}-${hash([this.identity, this.generation, key])}.json`);
  }

  private read<T>(path: string): T | undefined {
    try {
      return JSON.parse(readFileSync(path, 'utf8')) as T;
    } catch {
      return undefined;
    }
  }

  private write(path: string, value: unknown): void {
    mkdirSync(this.dir, { recursive: true, mode: 0o700 });
    const temporary = `${path}.${randomUUID()}.tmp`;
    writeFileSync(temporary, JSON.stringify(value), { mode: 0o600 });
    renameSync(temporary, path);
  }

  /** The saved result, unless the game has to be opened again. A pass from before `since` does not count. */
  result(key: HealthKey, since = 0): HealthResult | undefined {
    const result = this.read<HealthResult>(this.path('pair', key));
    if (
      !result ||
      !['passed', 'failed', 'skipped', 'no-access'].includes(result.status) ||
      !Number.isFinite(result.checkedAt)
    )
      return undefined;
    if (['passed', 'no-access'].includes(result.status) && !/^[0-9a-f]{64}$/u.test(result.sessionHash ?? ''))
      return undefined;
    if (result.status === 'failed' && typeof result.details !== 'string') return undefined;
    if (result.status !== 'failed' && (Date.now() < result.checkedAt || Date.now() - result.checkedAt >= 86_400_000))
      return undefined;
    if (result.status !== 'failed' && result.checkedAt < since) return undefined;
    if (result.status !== 'failed' && result.provisioned !== sessionFiles(key.game, key.role)) return undefined;
    return result;
  }

  save(key: HealthKey, result: Omit<HealthResult, 'checkedAt'>): void {
    this.write(this.path('pair', key), {
      ...result,
      checkedAt: Date.now(),
      ...(result.status !== 'failed' ? { provisioned: sessionFiles(key.game, key.role) } : {}),
    });
  }

  sessionVersion(key: HealthKey): string {
    return sessionFiles(key.game, key.role, true);
  }

  async isCurrent(): Promise<boolean> {
    return healthDeploymentCurrent(this.deployment());
  }

  deployment(): HealthDeployment {
    return { identity: this.identity, generation: this.generation };
  }

  async saveCurrent(key: HealthKey, result: Omit<HealthResult, 'checkedAt'>, session?: string): Promise<boolean> {
    if (!(await this.isCurrent()) || (session !== undefined && session !== this.sessionVersion(key))) return false;
    this.save(key, result);
    return true;
  }

  invalidatePasses(key: HealthKey): void {
    for (const role of roles)
      for (const device of devices) {
        const other = { ...key, role, device };
        if (['passed', 'no-access'].includes(this.result(other)?.status || ''))
          this.write(this.path('pair', other), { status: 'invalid', checkedAt: Date.now() });
      }
  }

  notification(key: Pick<HealthKey, 'game' | 'build' | 'release'>): {
    alerted?: boolean;
    repaired?: boolean;
    releaseQueued?: boolean;
  } {
    return this.read(this.path('game', { game: key.game, build: key.build, release: key.release })) || {};
  }

  notificationId(key: Pick<HealthKey, 'game' | 'build' | 'release'>): string {
    return hash([this.identity, this.generation, key.game, key.build, key.release]);
  }

  updateNotification(
    key: Pick<HealthKey, 'game' | 'build' | 'release'>,
    update: { alerted?: boolean; repaired?: boolean; releaseQueued?: boolean },
  ): void {
    this.write(this.path('game', { game: key.game, build: key.build, release: key.release }), {
      ...this.notification(key),
      ...update,
    });
  }

  needsWork(key: HealthKey): boolean {
    const result = this.result(key);
    if (!result) return true;
    if (result.status !== 'failed') return false;
    if (result.releasePending) return true;
    const notice = this.notification(key);
    return !notice.alerted || !notice.repaired;
  }
}
