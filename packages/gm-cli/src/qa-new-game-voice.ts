import { readFileSync } from 'node:fs';

import { CLIPS, dictateOn, dictationAttemptHealth, installFakeMic } from './qa-voice-e2e.js';

type Browser = Awaited<ReturnType<(typeof import('@ogm/gm-verify'))['launch']>>;
type Page = Awaited<ReturnType<Awaited<ReturnType<Browser['newContext']>>['newPage']>>;

/** Use the same recorded speech as the preview voice check, but on the actual wizard's own draft. */
export async function prepareNewGameVoice(page: Page, origin: string) {
  const context = page.context();
  const clip = readFileSync(new URL(`../qa/voice-e2e/${CLIPS.dictate}`, import.meta.url)).toString('base64');
  await context.grantPermissions(['local-network-access'], { origin });
  await context.addInitScript(installFakeMic, { dictate: clip });
}

export async function dictateNewGameTurn(page: Page, chatPath: string): Promise<string> {
  const wait = 60_000;
  const sockets: string[][] = [];
  page.on('websocket', (socket) => {
    if (!socket.url().includes('/ws/voice') || new URL(socket.url()).searchParams.get('mode') !== 'dictate') return;
    const frames: string[] = [];
    sockets.push(frames);
    socket.on('framereceived', ({ payload }) => {
      if (typeof payload === 'string') frames.push(payload);
    });
  });
  const text = await dictateOn(page, page.locator('.talk-host'), [chatPath], wait, () => undefined);
  const deadline = Date.now() + wait;
  while (!dictationAttemptHealth(sockets) && Date.now() < deadline) await page.waitForTimeout(250);
  if (!dictationAttemptHealth(sockets)) throw new Error('New Game dictation socket did not settle cleanly');
  return text;
}
