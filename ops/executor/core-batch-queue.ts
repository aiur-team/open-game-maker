import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

export function queueTickets(root: string): number[] {
  const queueFile = process.env.CORE_BATCH_QUEUE_FILE;
  if (queueFile) return readFileSync(queueFile, 'utf8').split(/\s+/).filter(Boolean).map(Number);
  try {
    const snapshot = JSON.parse(
      execFileSync(process.env.CORE_BATCH_AIUR_CLI ?? 'aiur-main', ['queue', 'show', '--json'], {
        cwd: process.env.CORE_BATCH_AIUR_ROOT ?? root,
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'pipe'],
        maxBuffer: 16 * 1024 * 1024,
        timeout: 60_000,
      }),
    ) as { schema_version: number; status: string; queues: { items: { number: number }[] }[] };
    if (snapshot.schema_version === 1 && ['running', 'writes_paused'].includes(snapshot.status)) {
      // Aiur emits rank-ordered sets and their members in planner order.
      return snapshot.queues.flatMap((queue) => queue.items.map((item) => item.number));
    }
  } catch {
    throw new Error('could not read the ranked Aiur queue with `queue show --json`');
  }
  throw new Error('ranked Aiur queue is unavailable or has an unsupported format');
}
