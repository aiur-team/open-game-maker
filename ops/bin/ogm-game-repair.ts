import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { parseEnv } from 'node:util';

import { loadEnv } from '../../packages/config/dist/index.js';

async function main(): Promise<void> {
  const [path, gameId, slug, buildId, phase, ...extra] = process.argv.slice(2);
  if (
    !path ||
    !gameId ||
    !slug ||
    !buildId ||
    ![gameId, slug, buildId].every((id) => /^[A-Za-z0-9_-]{1,200}$/u.test(id)) ||
    (phase !== 'candidate' && phase !== 'live' && phase !== 'promotion' && phase !== 'unavailable') ||
    extra.length
  ) {
    process.stderr.write('usage: ogm-game-repair <game id> <slug> <build id> <candidate|live|promotion|unavailable>\n');
    process.exitCode = 64;
    return;
  }
  const env = loadEnv(
    'game repair',
    { OGM_COMMIT_INTERNAL_URL: { kind: 'url' }, OGM_COMMIT_SERVICE_TOKEN: { kind: 'secret' } },
    parseEnv(readFileSync(path, 'utf8')),
  );
  const endpoint = new URL('/internal/commit', env.OGM_COMMIT_INTERNAL_URL);
  if (!['127.0.0.1', '[::1]', 'localhost'].includes(endpoint.hostname)) throw new Error('loopback required');
  const failure =
    phase === 'candidate' ? 'The candidate failed before promotion.' : 'The live build failed after promotion.';
  const body =
    phase === 'unavailable'
      ? 'The released game has no usable published build.'
      : phase === 'promotion'
        ? `The release policy refused promotion for build \`${buildId}\` after the real-path play check passed.`
        : `The real-path play check confirmed a game failure for build \`${buildId}\`. ${failure}`;
  // Browser output can contain untrusted text and access grants. The ticket only contains fixed text and identifiers.
  const response = await fetch(endpoint, {
    method: 'POST',
    redirect: 'error',
    headers: { authorization: `Bearer ${env.OGM_COMMIT_SERVICE_TOKEN}`, 'content-type': 'application/json' },
    body: JSON.stringify({
      kind: 'file_issue',
      gameId,
      title: `Repair ${slug} after a release failure`,
      body,
      labels: ['bug', 'needs-triage'],
      idempotencyKey: `game-repair-${createHash('sha256').update(gameId).digest('hex')}`,
      reconcile: true,
      updateExisting: true,
    }),
    signal: AbortSignal.timeout(30_000),
  });
  const result = (await response.json().catch(() => null)) as { ok?: boolean; sha?: string } | null;
  if (!response.ok || result?.ok !== true || typeof result.sha !== 'string' || !/^issue:[1-9]\d*$/u.test(result.sha)) {
    throw new Error('repair ticket delivery failed');
  }
  process.stdout.write(`Game repair ticket ${result.sha}\n`);
}

main().catch(() => {
  process.stderr.write('ogm-game-repair: could not deliver repair ticket through the commit service\n');
  process.exitCode = 1;
});
