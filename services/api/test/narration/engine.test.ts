import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { FsBlobStore } from '@ogm/blob-store';
import { expect, it } from 'vitest';

import { NarrationRenderer } from '../../src/narration/render.js';
import { makeDeps } from '../helpers.js';
import { fakeTranscode, silentWav } from './helpers.js';

it('keys narration to ElevenLabs when OpenAI runs the voice button, so cached lines are reused', async () => {
  const root = await mkdtemp(join(tmpdir(), 'ogm-narration-engine-'));
  try {
    const { sqlite } = makeDeps();
    const blobStore = new FsBlobStore({
      root,
      signingKey: 'narration-test-signing-key-0123456789',
      publicOrigin: 'https://api.example.test',
    });
    const wavPath = join(root, 'render.wav');
    const renderWith = async (provider: string) => {
      const renderer = new NarrationRenderer({
        sqlite,
        blobStore,
        hostUrl: 'http://127.0.0.1:40401',
        secret: 'voice-internal-test-secret',
        concurrency: 1,
        transcode: fakeTranscode,
        fetch: async (input) => {
          if (String(input).endsWith('/healthz')) return Response.json({ ok: true, provider });
          await writeFile(wavPath, silentWav());
          return Response.json({ wav_path: wavPath, format: 'pcm_24000', alignment: [] });
        },
      });
      const [result] = await renderer.renderLines([{ id: 'intro', text: 'hello' }]);
      return result;
    };

    const elevenlabs = await renderWith('elevenlabs_agents');
    expect(elevenlabs).toMatchObject({ cached: false });
    expect(await renderWith('openai_realtime')).toEqual({ ...elevenlabs, cached: true });
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
