import { expect, test } from '@playwright/test';
import { createServer } from 'node:net';

import { checkAudioMirror, ENGINES } from './check.js';

/* CI installs Chromium only; `tsx test/audio-mirror/check.ts` also runs WebKit. */
test('a game frame held suspended plays through the app context after one tap on the app', async () => {
  test.setTimeout(240_000);
  const occupied = createServer();
  const ownsPort = await new Promise<boolean>((resolve, reject) => {
    occupied.once('error', (error: NodeJS.ErrnoException) =>
      error.code === 'EADDRINUSE' ? resolve(false) : reject(error),
    );
    occupied.listen(43176, () => resolve(true));
  });
  try {
    const results = await checkAudioMirror(ENGINES.filter(([name]) => name === 'chromium'));
    expect(results.map(({ name }) => name)).toEqual([
      'chromium graph',
      'chromium sdk',
      'chromium imported-pcm',
      'chromium imported-media',
      'chromium imported-worklet',
    ]);
    for (const entry of results)
      expect(entry, `${entry.name}: ${JSON.stringify(entry.result)}`).toMatchObject({ pass: true });
  } finally {
    if (ownsPort) occupied.close();
  }
});
