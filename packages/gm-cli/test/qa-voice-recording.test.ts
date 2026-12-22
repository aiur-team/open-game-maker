import { readdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';

import { openVoiceRecording, writeVoiceReport } from '../src/qa-voice-recording.js';
import { tempDir } from './helpers.js';

it('persists voice results with an unverified deployment until the caller confirms it', async () => {
  const report = join(tempDir(), 'voice-e2e.json');
  const evidence = { sha: '0'.repeat(40), steps: [{ name: 'dictation', ok: true }] };
  const writeDeploymentVerdict = writeVoiceReport(report, evidence);
  const read = async () => JSON.parse(await readFile(report, 'utf8')) as Record<string, unknown>;
  await expect(read()).resolves.toEqual({ ...evidence, deploymentVerified: false });
  writeDeploymentVerdict(true);
  await expect(read()).resolves.toEqual({ ...evidence, deploymentVerified: true });
});

it.each(['voice clip', ''])('publishes only a finalized, nonempty voice clip (%j)', async (bytes) => {
  const out = tempDir();
  const clip = join(out, 'voice-e2e.webm');
  await writeFile(clip, 'previous run');
  let rawClip: string;
  const close = vi.fn(async () => writeFile(rawClip, bytes));
  const newContext = vi.fn(async (options: { recordVideo: { dir: string } }) => {
    rawClip = join(options.recordVideo.dir, 'playwright.webm');
    return { close, on: vi.fn() };
  });
  const recording = await openVoiceRecording(
    { newContext } as unknown as Parameters<typeof openVoiceRecording>[0],
    out,
    true,
  );
  const video = { path: async () => rawClip };
  const page = { video: () => video } as Parameters<typeof recording.finish>[0];
  const result = await recording.finish(page);

  expect(newContext).toHaveBeenCalledWith(
    expect.objectContaining({
      isMobile: true,
      recordVideo: { dir: expect.any(String), size: { width: 390, height: 844 } },
    }),
  );
  expect(close).toHaveBeenCalledOnce();
  const transfer = { bytes: 0, requests: 0, withoutBody: 0, cache: 'off' };
  if (bytes) {
    expect(result).toEqual({ clip, transfer });
    await expect(readFile(clip, 'utf8')).resolves.toBe(bytes);
    await expect(readdir(out)).resolves.toEqual(['voice-e2e.webm']);
  } else {
    expect(result).toEqual({ captureFailure: 'Error: browser recording is empty', transfer });
    await expect(readdir(out)).resolves.toEqual([]);
  }
});
