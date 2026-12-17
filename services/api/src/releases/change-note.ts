import type { ChangeNote } from '@ogm/contracts';
import { schema } from '@ogm/db';
import type { AppDeps } from '../app/types.js';
import { stableId } from '../design/store.js';
import type { ReleaseRuntime } from './service.js';

export function addChangeNote(
  deps: AppDeps,
  runtime: ReleaseRuntime,
  input: {
    gameId: string;
    jobId: string;
    kind: ChangeNote['kind'];
    source?: string;
    impact?: ChangeNote['impact'];
    url?: string;
    text: string;
  },
): ChangeNote {
  const note = { id: stableId('note', runtime.now()), ...input, createdAt: runtime.now().toISOString() };
  deps.db.insert(schema.changeNotes).values(note).run();
  return {
    jobId: input.jobId,
    kind: input.kind,
    ...(input.source ? { source: input.source } : {}),
    ...(input.impact ? { impact: input.impact } : {}),
    ...(input.url ? { url: input.url } : {}),
    text: input.text,
  };
}
