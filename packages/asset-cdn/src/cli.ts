import { appendFile, mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { parseArgs } from 'node:util';

import { FRAME_FILE } from './frame.js';
import { collectObjects, DEFAULT_GRACE_DAYS, readLedger, writeLedger } from './ledger.js';
import { CdnPublishError, MANIFEST_FILE, referencedObjects, type PlanEntry } from './publish.js';
import { reportLines, storageReport, type Pricing, type ProviderUsage } from './report.js';
import { cdnTargetFromEnv, R2CdnTarget } from './r2.js';
import { r2UsageFromEnv } from './r2-usage.js';
import { FsCdnTarget, type CdnTarget } from './target.js';

const HOUR_MS = 3_600_000;
const USAGE = `usage: ogm-asset-cdn gc --db <ogm.sqlite3> [--target-dir <dir>] --ledger <file> [--grace-days 14] [--apply]
       ogm-asset-cdn report [--target-dir <dir>] [--cap-usd <n>] [--pricing <json>] [--usage <file>] [--attention <file>] [--state <file>]`;

/**
 * The kept builds (the NUC keep set: every build whose artifact is still present) and the object keys each one's
 * cache plan references. A present build whose folder is gone holds nothing; a plan that exists but cannot be read
 * stops the pass, so an unreadable build never loses its objects. `inFlight` names builds registered in the last hour
 * whose folder does not exist yet: a publish that may be verifying objects this pass cannot see.
 */
export async function keptBuildObjects(
  dbPath: string,
  now: Date,
): Promise<{ kept: Map<string, string[]>; inFlight: string[] }> {
  // Loaded here so the report command does not print node:sqlite's experimental warning.
  const { DatabaseSync } = await import('node:sqlite');
  const db = new DatabaseSync(dbPath, { readOnly: true });
  let rows: { id: string; path: string; status: string; createdAt: string }[];
  try {
    rows = db
      .prepare(
        `SELECT id, artifact_path AS path, status, created_at AS createdAt
           FROM builds WHERE artifact = 'present' ORDER BY id`,
      )
      .all() as typeof rows;
  } finally {
    db.close();
  }
  const kept = new Map<string, string[]>();
  const inFlight: string[] = [];
  for (const { id, path, status, createdAt } of rows) {
    let raw: string;
    try {
      raw = await readFile(join(path, 'assets', 'cache-plan.json'), 'utf8');
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
      if (status === 'building' && now.getTime() - Date.parse(createdAt) < HOUR_MS) inFlight.push(id);
      continue;
    }
    let entries: PlanEntry[];
    try {
      entries = (JSON.parse(raw) as { entries: PlanEntry[] }).entries;
      if (!Array.isArray(entries)) throw new Error();
    } catch {
      throw new CdnPublishError('cache_plan_unreadable', id);
    }
    // The manifest key, then the frame ref, entry and runtime keys (#3324), one per line.
    const recorded: string[] = [];
    for (const file of [MANIFEST_FILE, FRAME_FILE]) {
      const text = await readFile(join(path, file), 'utf8').catch((error: unknown) => {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') return '';
        throw error;
      });
      recorded.push(
        ...text
          .split('\n')
          .map((line) => line.trim())
          .filter(Boolean),
      );
    }
    kept.set(id, [...referencedObjects(entries, path).map(({ key }) => key), ...recorded]);
  }
  return { kept, inFlight };
}

const PRICE_FIELDS = ['storagePerGbMonth', 'egressPerGb', 'freeStorageGb', 'minimumMonthly'] as const;

/** Every field is optional (default 0) but must be a finite, non-negative number; an unknown key is a typo. */
function parsePricing(text: string | undefined): Pricing {
  const pricing: Pricing = { storagePerGbMonth: 0, egressPerGb: 0, freeStorageGb: 0, minimumMonthly: 0 };
  if (!text) return pricing;
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error('--pricing must be a JSON object');
  }
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('--pricing must be a JSON object');
  }
  for (const [key, value] of Object.entries(parsed)) {
    if (!(PRICE_FIELDS as readonly string[]).includes(key)) throw new Error(`--pricing has unknown field ${key}`);
    if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
      throw new Error(`--pricing ${key} must be a non-negative number`);
    }
    pricing[key as (typeof PRICE_FIELDS)[number]] = value;
  }
  return pricing;
}

/** `--target-dir` (blank counts as unset), else the R2 store named in the environment. */
function target(dir: string | undefined): CdnTarget {
  if (dir) return new FsCdnTarget(dir);
  const store = cdnTargetFromEnv('asset-cdn');
  if (!store) throw new Error('set --target-dir or the OGM_ASSET_CDN_R2_* names');
  return store;
}

async function gcCommand(values: Record<string, string | boolean | undefined>, now: Date): Promise<number> {
  const db = values.db as string | undefined;
  const ledgerPath = values.ledger as string | undefined;
  if (!db || !ledgerPath) throw new Error('set --db and --ledger');
  const graceDays = values['grace-days'] === undefined ? DEFAULT_GRACE_DAYS : Number(values['grace-days']);
  const store = target(values['target-dir'] as string | undefined);
  const ledger = await readLedger(ledgerPath);
  let result = await collectObjects({
    target: store,
    ledger,
    kept: (await keptBuildObjects(db, now)).kept,
    now,
    graceDays,
  });
  // A build published since the first read may now reference an object the dry run selected: read the keep set again,
  // and delete nothing while a publish is still verifying objects it may share with the selection.
  if (values.apply) {
    const { kept, inFlight } = await keptBuildObjects(db, now);
    if (inFlight.length)
      throw new Error(`publish in flight (${inFlight.join(', ')}); nothing deleted, run again later`);
    result = await collectObjects({ target: store, ledger, kept, now, graceDays, apply: true });
  }
  await writeLedger(ledgerPath, result.ledger);
  for (const line of result.lines.filter(({ action }) => action !== 'keep')) {
    console.log(`${line.action} ${line.key} ${line.bytes} bytes (${line.why})`);
  }
  const selected = result.lines.filter(({ action }) => action !== 'keep');
  console.log(
    `CDN GC ${values.apply ? 'applied' : 'dry run'}: ${result.lines.length} stored, ${selected.length} ` +
      `${values.apply ? 'deleted' : 'would be deleted'}, grace ${graceDays} days`,
  );
  return 0;
}

/** What Settings > Budget reads (#3721), replaced in one step so that no reader sees half a file. */
async function writeState(path: string, at: string, r2MonthToDateUsd: number): Promise<void> {
  await mkdir(dirname(path), { recursive: true, mode: 0o700 });
  await writeFile(`${path}.new`, `${JSON.stringify({ at, r2MonthToDateUsd })}\n`, { mode: 0o600 });
  await rename(`${path}.new`, path);
}

async function reportCommand(values: Record<string, string | boolean | undefined>, now: Date): Promise<number> {
  const store = target(values['target-dir'] as string | undefined);
  const pricingText = (values.pricing as string | undefined) || undefined;
  const pricing = parsePricing(pricingText);
  const usagePath = values.usage as string | undefined;
  let usage = usagePath ? (JSON.parse(await readFile(usagePath, 'utf8')) as ProviderUsage) : undefined;
  const capText = (values['cap-usd'] as string | undefined) || undefined;
  const capUsd = capText === undefined ? undefined : Number(capText);
  if (capUsd !== undefined && !Number.isFinite(capUsd)) throw new Error('--cap-usd must be a number');
  // Zero prices would keep the alarm green whatever the store costs.
  if (capUsd !== undefined && !pricingText) throw new Error('--cap-usd needs --pricing from the provider price page');
  let usageFailed = false;
  if (!usagePath && store instanceof R2CdnTarget) {
    try {
      usage = await r2UsageFromEnv(now);
    } catch {
      // Keep the storage estimate and budget alert available during an analytics outage.
      console.error('ogm-asset-cdn: R2 analytics unavailable; check token permissions and connectivity');
      usageFailed = true;
    }
  }
  const report = await storageReport({ target: store, pricing, usage, capUsd, now });
  const state = values.state as string | undefined;
  // Without the provider's prices the cost is not known, and a zero would read as a bill.
  if (state && pricingText) await writeState(state, report.at, report.costMonthToDateUsd);
  const lines = reportLines(report);
  for (const line of lines) console.log(line);
  const attention = values.attention as string | undefined;
  const alerts = lines.filter((line) => line.startsWith('HS_ATTENTION '));
  if (attention && alerts.length) {
    const time = now.toISOString().slice(11, 16);
    await appendFile(attention, alerts.map((line) => `- ${time}Z ${line}\n`).join(''), { mode: 0o600 });
  }
  return usageFailed ? 1 : 0;
}

export async function runAssetCdnCli(argv: string[], now = new Date()): Promise<number> {
  try {
    const { positionals, values } = parseArgs({
      args: argv,
      allowPositionals: true,
      options: {
        db: { type: 'string' },
        'target-dir': { type: 'string' },
        ledger: { type: 'string' },
        'grace-days': { type: 'string' },
        apply: { type: 'boolean' },
        'cap-usd': { type: 'string' },
        pricing: { type: 'string' },
        usage: { type: 'string' },
        attention: { type: 'string' },
        state: { type: 'string' },
      },
    });
    if (positionals[0] === 'gc') return await gcCommand(values, now);
    if (positionals[0] === 'report') return await reportCommand(values, now);
    console.error(USAGE);
    return 2;
  } catch (error) {
    console.error(`ogm-asset-cdn: ${(error as Error).message}`);
    return 1;
  }
}
