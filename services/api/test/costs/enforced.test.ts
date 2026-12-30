import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { schema } from '@ogm/db';
import { expect, it, vi } from 'vitest';

import { testTempDir } from '../../../../scripts/test/temp-directories.js';
import { resumeTarget, stopTarget } from '../../src/costs/controls.js';
import { tick } from '../../src/jobs/scheduler.js';
import { requireResumable } from '../../src/jobs/authorize.js';
import { NarrationRenderer } from '../../src/narration/render.js';
import { pausedWords } from '../../src/voice/paused-words.js';
import { seededApp, X } from '../admin-fixture.js';
import { asUser, makeDeps } from '../helpers.js';
import { setup as jobSetup } from '../jobs/work-setup.js';
import { fakeTranscode, silentWav } from '../narration/helpers.js';

const NOW = new Date('2026-12-18T11:00:00.000Z');
const by = { userId: X.admin.userId };

it('admits no job while the agents are stopped, and takes it once they are back', () => {
  const { deps, lifecycle, job } = jobSetup('running');
  deps.db.update(schema.jobs).set({ state: 'queued', aiurRepo: null, aiurIssueNumber: null }).run();
  deps.db.delete(schema.jobTickets).run(); // never filed
  const run = () => tick({ ...lifecycle, now: () => NOW });
  stopTarget(deps.db, 'agents', by, NOW);
  expect(run()).toEqual([]);
  expect(job().state).toBe('queued');
  resumeTarget(deps.db, 'agents', { resetsAt: '2027-01-01T00:00:00.000Z' }, by, NOW);
  expect(run()).toEqual(['j_1']);
});

it("does not let a creator's Resume lift the stop", () => {
  const { db } = makeDeps();
  requireResumable(db, 'running');
  stopTarget(db, 'total', by, NOW);
  expect(() => requireResumable(db, 'running')).toThrow(expect.objectContaining({ code: 'paused_by_admin' }));
  expect(pausedWords('admin').waitingOn).toContain('paused by an admin');
});

it.each(['elevenlabs', 'total'] as const)('gives out no voice token while %s is stopped', async (provider) => {
  const { app, deps } = await seededApp();
  const ask = async (path: string) => {
    const response = await app.request(`/api/v1/voice/${path}`, {
      method: 'POST',
      headers: { ...asUser(X.creator.userId), 'content-type': 'application/json' },
      body: JSON.stringify({ target: { kind: 'build', game_id: X.game, creator_id: X.creator.userId, job_id: 'j' } }),
    });
    return ((await response.json()) as { error?: string }).error;
  };
  expect(await ask('token')).not.toBe('paused_by_admin');
  stopTarget(deps.db, provider, by, NOW);
  expect([await ask('token'), await ask('dictation-token')]).toEqual(['paused_by_admin', 'paused_by_admin']);
});

it('makes no new voice line while voice is stopped, and still plays the ones it has', async () => {
  const { sqlite, blobStore } = makeDeps();
  const wav = join(testTempDir('ogm-cost-narration-'), 'line.wav');
  await writeFile(wav, silentWav());
  const render = vi.fn(async () => Response.json({ wav_path: wav, format: 'pcm_24000', alignment: [] }));
  const fetch = vi.fn(async (url: string) =>
    url.endsWith('/healthz') ? Response.json({ ok: true, provider: 'fake' }) : render(),
  ) as unknown as typeof globalThis.fetch;
  let off = false;
  const renderer = new NarrationRenderer({
    sqlite,
    blobStore,
    hostUrl: 'http://127.0.0.1:1',
    secret: 'invented',
    concurrency: 1,
    fetch,
    transcode: fakeTranscode,
    stopped: () => off,
  });
  const old = { id: 'old', text: 'hello', voice: 'default', lang: 'en' };
  await renderer.renderLines([old]);
  off = true;
  expect(await renderer.renderLines([old, { ...old, id: 'new', text: 'goodbye' }])).toMatchObject([
    { id: 'old', cached: true },
    { id: 'new', status: 'failed', reason: 'paused_by_admin' },
  ]);
  expect(render).toHaveBeenCalledOnce();
});
