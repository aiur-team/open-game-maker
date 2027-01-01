import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

import { AgentRules, DEFAULT_AGENT_RULES } from '@ogm/contracts';
import { schema, type Db } from '@ogm/db';
import { eq } from 'drizzle-orm';

const KEY = 'agent_rules';

const stored = (db: Db): string | undefined =>
  db.select().from(schema.appMeta).where(eq(schema.appMeta.key, KEY)).get()?.value;

/** How new tasks get their agent: one set of rules for the whole app (#5123). */
export function readAgentRules(db: Db): AgentRules {
  const text = stored(db);
  return text === undefined ? DEFAULT_AGENT_RULES : AgentRules.parse(JSON.parse(text));
}

/** Whether this host's launcher asks for the rules: it leaves this mark when it does. Without it they would change nothing. */
export const launcherAsks = (file: string | null): file is string => file !== null && existsSync(`${file}.launcher`);

/**
 * The rules for this host's worker launcher (ops/bin/agent-pick.py), which does not ask the API. Nothing is written
 * until an admin changes something: without the file the launcher works as it always did.
 */
export function writeAgentRulesFile(db: Db, file: string): void {
  const text = stored(db);
  if (text === undefined) return;
  let old: string | undefined;
  try {
    old = readFileSync(file, 'utf8');
  } catch {
    // Not there yet, or unreadable: written below.
  }
  if (old === `${text}\n`) return;
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(`${file}.new`, `${text}\n`);
  renameSync(`${file}.new`, file);
}

/** The launcher knows before the admin is told that it is saved; if it cannot, the old rules stay. */
export function saveAgentRules(db: Db, rules: AgentRules, file: string): void {
  const value = JSON.stringify(rules);
  db.transaction((tx) => {
    tx.insert(schema.appMeta)
      .values({ key: KEY, value })
      .onConflictDoUpdate({ target: schema.appMeta.key, set: { value } })
      .run();
    writeAgentRulesFile(tx as unknown as Db, file);
  });
}
