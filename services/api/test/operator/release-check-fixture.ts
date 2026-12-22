import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { schema } from '@ogm/db';
import { eq } from 'drizzle-orm';
import { expect } from 'vitest';
import { builtFiles } from '../builds/fixtures.js';
import { INTERNAL_TOKEN, type makeApp, type makeDeps } from '../helpers.js';
import { ids } from '../release-fixtures.js';

const game = '/internal/operator/games/castle-game';
const headers = { 'x-ogm-internal': INTERNAL_TOKEN, 'content-type': 'application/json' };

export function makeUpload(deps: ReturnType<typeof makeDeps>, app: Awaited<ReturnType<typeof makeApp>>['app']) {
  return async function upload(gitSha: string, bad = false, status = 201) {
    const dir = builtFiles();
    const current = deps.db
      .select({ id: schema.games.publishedReleaseId })
      .from(schema.games)
      .where(eq(schema.games.id, ids.game))
      .get();
    writeFileSync(
      join(dir, '.ogm-release-notes.json'),
      JSON.stringify({
        baseReleaseId: current?.id ?? null,
        baseSha: null,
        entries: [{ kind: 'change', impact: 'patch', source: `commit:${gitSha}`, text: 'Updated the game' }],
      }),
    );
    if (bad) writeFileSync(join(dir, 'assets/main.js'), "throw new Error('Cannot start the level');\n");
    const archive = execFileSync('tar', ['--format=ustar', '-czf', '-', '-C', dir, '.']);
    const checks = await app.request(`${game}/publish-checks`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        gitSha,
        artifactSha256: createHash('sha256').update(archive).digest('hex'),
        surface: 'game',
        sizes: [],
        checks: [
          { name: 'pnpm run build', result: 'passed' },
          { name: 'pnpm run test', result: 'passed' },
        ],
      }),
    });
    expect(checks.status).toBe(201);
    const { id } = (await checks.json()) as { id: string };
    const staged = await app.request(`${game}/builds`, {
      method: 'POST',
      headers: { ...headers, 'x-gm-sha': gitSha, 'x-gm-check-id': id, 'content-type': 'application/gzip' },
      body: archive,
    });
    const body = (await staged.json()) as { buildId: string; publishResult: string };
    expect(staged.status, JSON.stringify(body)).toBe(status);
    return body;
  };
}
