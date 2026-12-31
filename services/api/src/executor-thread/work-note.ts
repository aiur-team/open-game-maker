import { eq } from 'drizzle-orm';

import { schema } from '@ogm/db';

import type { AppDeps } from '../app/types.js';

const KEY = 'executor_work_note';

/** What is being worked on, in the words of whoever coordinates the work, and when they wrote it (#3955). */
export type WorkNote = { text: string; setAt: string };

export function workNote({ db }: Pick<AppDeps, 'db'>): WorkNote | null {
  const row = db.select().from(schema.appMeta).where(eq(schema.appMeta.key, KEY)).get();
  return row ? (JSON.parse(row.value) as WorkNote) : null;
}

export function setWorkNote({ db }: Pick<AppDeps, 'db'>, text: string): WorkNote {
  const note = { text, setAt: new Date().toISOString() };
  const value = JSON.stringify(note);
  db.insert(schema.appMeta)
    .values({ key: KEY, value })
    .onConflictDoUpdate({ target: schema.appMeta.key, set: { value } })
    .run();
  return note;
}
