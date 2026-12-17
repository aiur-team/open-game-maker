import { appendFile, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { parseArgs } from 'node:util';

import { collectObjects, DEFAULT_GRACE_DAYS, readLedger, writeLedger } from './ledger.js';
import { CdnPublishError, referencedObjects, type PlanEntry } from './publish.js';
import { reportLines, storageReport, type Pricing, type ProviderUsage } from './report.js';
import { FsCdnTarget, type CdnTarget } from './target.js';

const USAGE = `usage: ogm-asset-cdn gc --db <ogm.sqlite3> --target-dir <dir> --ledger <file> [--grace-days 14] [--apply]
       ogm-asset-cdn report --target-dir <dir> [--cap-usd <n>] [--pricing <json>] [--usage <file>] [--attention <file>]`;

/**
 * The kept builds (the NUC keep set: every build whose artifact is still present) and the object keys each one's
 * cache plan references. A present build whose folder is gone holds nothing; a plan that exists but cannot be read
 * stops the pass, so an unreadable build never loses its objects.
 */
export async function keptBuildObjects(dbPath: string): Promise<Map<string, string[]>> {
  // Loaded here so the report command does not print node:sqlite's experimental warning.
  const { DatabaseSync } = await import('node:sqlite');
  const db = new DatabaseSync(dbPath, { readOnly: true });
  let rows: { id: string; path: string }[];
  try {
    rows = db.prepare("SELECT id, artifact_path AS path FROM builds WHERE artifact = 'present' ORDER BY id").all() as {
      id: string;
      path: string;
    }[];
  } finally {
    db.close();
  }
  const kept = new Map<string, string[]>();
  for (const { id, path } of rows) {
    let raw: string;
    try {
      raw = await readFile(join(path, 'assets', 'cache-plan.json'), 'utf8');
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') continue;
      throw error;
    }
    let entries: PlanEntry[];
    try {
      entries = (JSON.parse(raw) as { entries: PlanEntry[] }).entries;
      if (!Array.isArray(entries)) throw new Error();
    } catch {
      throw new CdnPublishError('cache_plan_unreadable', id);
    }
    kept.set(
      id,
      referencedObjects(entries, path).map(({ key }) => key),
    );
  }
  return kept;
}

function target(dir: string | undefined): CdnTarget {
  if (!dir) throw new Error('set --target-dir');
  return new FsCdnTarget(dir);
}

async function gcCommand(values: Record<string, string | boolean | undefined>, now: Date): Promise<number> {
  const db = values.db as string | undefined;
  const ledgerPath = values.ledger as string | undefined;
  if (!db || !ledgerPath) throw new Error('set --db and --ledger');
  const graceDays = values['grace-days'] === undefined ? DEFAULT_GRACE_DAYS : Number(values['grace-days']);
  const store = target(values['target-dir'] as string | undefined);
  const ledger = await readLedger(ledgerPath);
  const dryRun = await collectObjects({ target: store, ledger, kept: await keptBuildObjects(db), now, graceDays });
  let result = dryRun;
  // A build published since the first read may now reference an object the dry run selected: read the keep set again.
  if (values.apply) {
    result = await collectObjects({
      target: store,
      ledger,
      kept: await keptBuildObjects(db),
      now,
      graceDays,
      apply: true,
    });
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

async function reportCommand(values: Record<string, string | boolean | undefined>, now: Date): Promise<number> {
  const store = target(values['target-dir'] as string | undefined);
  const pricing: Pricing = {
    storagePerGbMonth: 0,
    egressPerGb: 0,
    freeStorageGb: 0,
    minimumMonthly: 0,
    ...(JSON.parse((values.pricing as string | undefined) || '{}') as Partial<Pricing>),
  };
  const usagePath = values.usage as string | undefined;
  const usage = usagePath ? (JSON.parse(await readFile(usagePath, 'utf8')) as ProviderUsage) : undefined;
  const capText = (values['cap-usd'] as string | undefined) || undefined;
  const capUsd = capText === undefined ? undefined : Number(capText);
  if (capUsd !== undefined && !Number.isFinite(capUsd)) throw new Error('--cap-usd must be a number');
  const lines = reportLines(await storageReport({ target: store, pricing, usage, capUsd, now }));
  for (const line of lines) console.log(line);
  const attention = values.attention as string | undefined;
  const alerts = lines.filter((line) => line.startsWith('HS_ATTENTION '));
  if (attention && alerts.length) {
    const time = now.toISOString().slice(11, 16);
    await appendFile(attention, alerts.map((line) => `- ${time}Z ${line}\n`).join(''), { mode: 0o600 });
  }
  return 0;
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
