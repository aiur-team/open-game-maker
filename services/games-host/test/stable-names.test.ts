import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, expect, it } from 'vitest';

import { createArtifactProof } from '../src/artifact-proof.js';
import { markComplete } from '../src/layout.js';
import { createApp } from '../src/server.js';

/** Game scripts carry no hash in their names (#4124), so one name means other bytes in every build. */
const SCRIPT = 'assets/index.chunk.js';
const SECRET = 'p'.repeat(48);
const GRANT = 'z'.repeat(43);
let root: string;

/** The list publish writes: the host lets a browser keep only files whose hash it can check there. */
function plan(buildId: string, text: string) {
  const none = { bytes: 0, files: 0 };
  const phases = { boot: none, ready: none, stream: none };
  return {
    version: 1,
    gameId: 'demo',
    buildId,
    built: '2026-12-01T00:00:00.000Z',
    sdkVersion: '1',
    tiers: ['desktop'],
    entries: [
      {
        sha256: createHash('sha256').update(text).digest('hex'),
        sourcePath: SCRIPT,
        url: SCRIPT,
        bytes: text.length,
        kind: 'code',
        phase: 'boot',
        tiers: ['*'],
      },
    ],
    totals: { desktop: phases, mobile: phases, low: phases },
  };
}

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'ogm-stable-names-'));
  for (const id of ['b1', 'b2']) {
    await mkdir(join(root, 'demo', id, 'assets'), { recursive: true });
    const text = `run('${id}');`;
    await writeFile(join(root, 'demo', id, SCRIPT), text);
    await writeFile(join(root, 'demo', id, 'assets/cache-plan.json'), JSON.stringify(plan(id, text)));
    await markComplete(join(root, 'demo', id));
  }
});
afterEach(() => rm(root, { recursive: true, force: true }));

it('serves a script name from the build in the address, and lets no browser keep it', async () => {
  const app = createApp({
    root,
    appOrigin: 'https://app.example.test',
    version: 'test',
    workerScript: join(root, 'game-cache.js'),
    artifactProofSecret: SECRET,
    // The most a session may keep: even then only a name with a hash in it is kept.
    authorize: async () => ({ allowed: true, cacheable: true }),
  });
  const tags = new Set<string | null>();
  for (const id of ['b1', 'b2', 'b1'])
    for (const path of [`/h/demo/${id}/${SCRIPT}`, `/d/demo/${id}/${GRANT}/${SCRIPT}`, `/g/demo/${id}/${SCRIPT}`]) {
      const headers = path.startsWith('/h/')
        ? { 'x-ogm-artifact-proof': createArtifactProof(SECRET, 'GET', path) }
        : undefined;
      const response = await app.request(path, { headers });
      expect([path, response.status, await response.text()]).toEqual([path, 200, `run('${id}');`]);
      expect([path, response.headers.get('cache-control')]).toEqual([path, 'no-store']);
      tags.add(response.headers.get('etag'));
    }
  expect(tags.size).toBe(2);
});
