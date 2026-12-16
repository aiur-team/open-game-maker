import { randomUUID } from 'node:crypto';
import { appendFileSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { env } from 'node:process';
import { DatabaseSync } from 'node:sqlite';
import { parseArgs } from 'node:util';
import { isPublicAppOrigin } from './qa-app-origin.ts';

const HOUR_MS = 3_600_000;
const GB_BYTES = 1_000_000_000;
const ALERT_BYTES = 150_000_000;
const CREDITS_PER_GB = 20;

type Sample = { used: number; last_updated_at: string };
type AutomationCursor = { id: number; receivedAt: string };
type WatchState = { sample?: Sample; automation?: AutomationCursor };
type Alert = { kind: 'netlify' | 'netlify-automation'; message: string };

function isSampleTimestamp(value: unknown): value is string {
  if (typeof value !== 'string' || !Number.isFinite(Date.parse(value))) return false;
  const match = /^(\d{4}-\d{2}-\d{2})T(?:[01]\d|2[0-3]):\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/u.exec(value);
  if (!match) return false;
  const calendarDay = new Date(`${match[1]}T00:00:00Z`);
  return Number.isFinite(calendarDay.getTime()) && calendarDay.toISOString().slice(0, 10) === match[1];
}

function isSample(value: unknown): value is Sample {
  const sample = value as Partial<Sample> | null;
  return (
    typeof sample?.used === 'number' &&
    Number.isSafeInteger(sample.used) &&
    sample.used >= 0 &&
    isSampleTimestamp(sample.last_updated_at)
  );
}

function readState(path: string): WatchState {
  try {
    const state = JSON.parse(readFileSync(path, 'utf8')) as WatchState | null;
    if (!state || typeof state !== 'object' || Array.isArray(state)) throw new Error();
    if (state.sample !== undefined && !isSample(state.sample)) throw new Error();
    if (
      state.automation !== undefined &&
      (!Number.isSafeInteger(state.automation?.id) ||
        state.automation.id < 1 ||
        !isSampleTimestamp(state.automation.receivedAt))
    ) {
      throw new Error();
    }
    return { sample: state.sample, automation: state.automation };
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return {};
    throw new Error('cannot read the watcher state', { cause: error });
  }
}

function saveState(path: string, state: WatchState): void {
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  const temporary = `${path}.${randomUUID()}.tmp`;
  try {
    writeFileSync(temporary, `${JSON.stringify(state)}\n`, { flag: 'wx', mode: 0o600 });
    renameSync(temporary, path);
  } finally {
    rmSync(temporary, { force: true });
  }
}

function readToken(path: string): string {
  try {
    const config = JSON.parse(readFileSync(path, 'utf8'));
    const token: unknown = config.users?.[config.userId]?.auth?.token;
    if (typeof token === 'string' && /^[!-~]+$/u.test(token)) return token;
  } catch {
    // Config parse errors may quote the file contents.
  }
  throw new Error('Netlify CLI config has no readable active login');
}

async function readBandwidth(endpoint: string, config: string): Promise<Sample> {
  const token = readToken(config);
  let response: Response;
  try {
    response = await fetch(endpoint, {
      method: 'GET',
      headers: { Authorization: `Bearer ${token}` },
      redirect: 'error',
      signal: AbortSignal.timeout(15_000),
    });
  } catch {
    throw new Error('bandwidth GET failed');
  }
  if (!response.ok) {
    await response.body?.cancel();
    throw new Error(`bandwidth GET returned HTTP ${response.status}`);
  }
  const sample: unknown = await response.json().catch(() => null);
  if (!isSample(sample)) throw new Error('bandwidth response has invalid used or last_updated_at');
  return { used: sample.used, last_updated_at: sample.last_updated_at };
}

function observeBandwidth(previous: Sample | undefined, sample: Sample): Alert | undefined {
  const reading = `used=${sample.used} bytes last_updated_at=${sample.last_updated_at}`;
  if (!previous) {
    console.log(`Netlify bandwidth baseline ${reading}`);
    return;
  }
  const elapsedHours = (Date.parse(sample.last_updated_at) - Date.parse(previous.last_updated_at)) / HOUR_MS;
  if (elapsedHours <= 0) {
    console.log(`Netlify bandwidth unchanged sample timestamp ${reading}`);
    return;
  }
  if (sample.used < previous.used) {
    console.log(`Netlify bandwidth counter reset ${reading}`);
    return;
  }
  const delta = sample.used - previous.used;
  const gbPerHour = delta / GB_BYTES / elapsedHours;
  const rate = `${gbPerHour.toFixed(3)} GB/h, ${(gbPerHour * CREDITS_PER_GB * 24).toFixed(1)} credits/day`;
  const interval = `+${delta} bytes over ${elapsedHours.toFixed(2)} h (${rate})`;
  console.log(`Netlify bandwidth ${reading} ${interval}`);
  if (delta > ALERT_BYTES) return { kind: 'netlify', message: `bandwidth grew ${interval}` };
}

function automationOpens(path: string, now: Date) {
  const db = new DatabaseSync(path, { readOnly: true });
  try {
    const rows = db
      .prepare(
        `SELECT origin, COUNT(*) AS count, MAX(id) AS latestId, MAX(received_at) AS latestAt
         FROM client_events
         WHERE received_at > ? AND received_at <= ? AND kind = 'app_open'
           AND (instr(device, 'iPhone OS 17_5') OR instr(device, 'Pixel 7') OR instr(device, 'HeadlessChrome'))
         GROUP BY origin`,
      )
      .all(new Date(now.getTime() - HOUR_MS).toISOString(), now.toISOString());
    const hosts = new Map<string, number>();
    const cursor: AutomationCursor = { id: 0, receivedAt: '' };
    let count = 0;
    for (const row of rows) {
      if (typeof row.origin !== 'string' || !URL.canParse(row.origin)) continue;
      const url = new URL(row.origin);
      if (url.protocol !== 'https:' && url.protocol !== 'http:') continue;
      if (!/^[a-z0-9.-]+$/u.test(url.hostname) || !isPublicAppOrigin(url.origin)) continue;
      const opens = Number(row.count);
      count += opens;
      hosts.set(url.hostname, (hosts.get(url.hostname) ?? 0) + opens);
      cursor.id = Math.max(cursor.id, Number(row.latestId));
      if (typeof row.latestAt === 'string' && row.latestAt > cursor.receivedAt) {
        cursor.receivedAt = row.latestAt;
      }
    }
    const suffix = count
      ? ` (${[...hosts]
          .sort()
          .map(([host, opens]) => `${host}=${opens}`)
          .join(', ')})`
      : '';
    const message = `${count} automated app open${count === 1 ? '' : 's'} in the last hour${suffix}`;
    console.log(`Netlify telemetry ${message}`);
    return { cursor, message };
  } finally {
    db.close();
  }
}

function fixtureOrigin(endpoint: string, config: string | undefined): string {
  if (config && URL.canParse(endpoint)) {
    const url = new URL(endpoint);
    if (url.origin === endpoint.replace(/\/$/u, '') && url.protocol === 'http:' && url.hostname === '127.0.0.1') {
      return url.origin;
    }
  }
  throw new Error('--test-endpoint requires an HTTP loopback origin and explicit --config');
}

function options() {
  const { values } = parseArgs({
    options: {
      account: { type: 'string' },
      db: { type: 'string' },
      state: { type: 'string' },
      attention: { type: 'string' },
      config: { type: 'string' },
      'test-endpoint': { type: 'string' },
      'dry-run': { type: 'boolean' },
    },
  });
  const account = values.account || env.OGM_NETLIFY_ACCOUNT;
  if (!account || !/^[a-z0-9][a-z0-9-]*$/iu.test(account))
    throw new Error('set a valid Netlify account with --account');
  const origin = values['test-endpoint']
    ? fixtureOrigin(values['test-endpoint'], values.config)
    : 'https://api.netlify.com';
  const dataDir = env.OGM_DATA_DIR?.replace(/^~(?=\/|$)/u, () => homedir());
  const db = values.db || (dataDir && join(dataDir, 'ogm.sqlite3'));
  if (!db) throw new Error('set --db or OGM_DATA_DIR to locate the telemetry database');
  return {
    endpoint: `${origin}/api/v1/accounts/${account}/bandwidth`,
    db,
    state: values.state || join(homedir(), '.local/state/ogm/netlify-bandwidth-watch.json'),
    attention: values.attention || env.HS_ATTENTION || env.OGM_QA_ATTENTION,
    config: values.config || join(env.XDG_CONFIG_HOME || join(homedir(), '.config'), 'netlify/config.json'),
    dryRun: values['dry-run'],
  };
}

async function watch(settings: ReturnType<typeof options>): Promise<void> {
  const now = new Date();
  const prior = readState(settings.state);
  const next = { ...prior };
  const alerts: Alert[] = [];
  try {
    const sample = await readBandwidth(settings.endpoint, settings.config);
    const alert = observeBandwidth(prior.sample, sample);
    if (!prior.sample || Date.parse(sample.last_updated_at) > Date.parse(prior.sample.last_updated_at)) {
      next.sample = sample;
    }
    if (alert) alerts.push(alert);
  } catch (error) {
    console.error(`Netlify bandwidth: ${(error as Error).message}`);
    process.exitCode = 1;
  }
  try {
    const { cursor, message } = automationOpens(settings.db, now);
    // A restored SQLite backup can assign lower IDs to newly received opens.
    if (
      cursor.id > 0 &&
      (!prior.automation || cursor.id > prior.automation.id || cursor.receivedAt > prior.automation.receivedAt)
    ) {
      next.automation = cursor;
      alerts.push({ kind: 'netlify-automation', message });
    }
  } catch {
    console.error('Netlify telemetry: cannot query the read-only client_events database');
    process.exitCode = 1;
  }
  const attentionLines = alerts.map(({ kind, message }) => `HS_ATTENTION ${kind}: ${message}`);
  for (const line of attentionLines) console.log(line);
  if (settings.dryRun) return;
  if (settings.attention && attentionLines.length) {
    const time = now.toISOString().slice(11, 16);
    const lines = attentionLines.map((line) => `- ${time}Z ${line}\n`);
    appendFileSync(settings.attention, lines.join(''), { mode: 0o600 });
  }
  if (next.sample !== prior.sample || next.automation !== prior.automation) {
    saveState(settings.state, next);
  }
}

try {
  await watch(options());
} catch (error) {
  console.error(`Netlify watcher: ${(error as Error).message}`);
  process.exitCode = 1;
}
