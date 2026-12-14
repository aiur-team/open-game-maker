import { expect, type Page, type WebSocketRoute } from '@playwright/test';

import { installAuthRoutes } from '../fixtures/auth-routes';
import { installGameApi } from './mock-game-api';

type CaptureWindow = Window & { testMicrophoneTracks?: MediaStreamTrack[] };

/** Run the signed-in Edit composer with synthetic media and the production voice client protocol. */
export async function installEditVoiceFixture(page: Page, beforeNavigate?: (page: Page) => Promise<void>) {
  await installAuthRoutes(page, { signedIn: true });
  await installGameApi(page);
  await page.route('**/api/v1/me/commands**', (route) => route.fulfill({ json: { commands: [], sessions: [] } }));
  await page.route('**/api/v1/me/core-commands', (route) => route.fulfill({ json: { commands: [], targets: [] } }));
  await page.route('**/api/v1/games/game/branches', (route) => route.fulfill({ json: { branches: [] } }));
  await page.route('**/api/v1/games', (route) => route.fulfill({ json: { games: [] } }));
  await page.route('**/api/v1/budget/status', (route) => route.fulfill({ json: { unitLabel: 'coins' } }));

  const tokens: unknown[] = [];
  const starts: Array<{ url: string; target: unknown }> = [];
  let ends = 0;
  let audioFrames = 0;
  let socket: WebSocketRoute | undefined;
  const send = (frame: { type: string; [key: string]: unknown }) => {
    if (!socket) throw new Error('The voice socket has not connected');
    socket.send(JSON.stringify({ v: 1, ...frame }));
  };
  await page.route('**/api/v1/voice/token', (route) => {
    tokens.push(route.request().postDataJSON());
    return route.fulfill({
      json: {
        token: 'voice-token',
        url: 'wss://voice.example.test/session',
        expires_at: new Date(Date.now() + 600_000).toISOString(),
      },
    });
  });
  await page.route('**/api/v1/voice/dictation-token', (route) =>
    route.fulfill({ json: { token: 'dictation-token', url: 'wss://dictation.example.test/session' } }),
  );
  await page.routeWebSocket('wss://dictation.example.test/**', (connection) => {
    connection.onMessage((data) => {
      if ((JSON.parse(String(data)) as { type: string }).type !== 'commit') return;
      connection.send(JSON.stringify({ v: 1, type: 'transcript', kind: 'final', text: '' }));
      connection.send(JSON.stringify({ v: 1, type: 'ended' }));
    });
  });
  await page.routeWebSocket('wss://voice.example.test/**', (connection) => {
    socket = connection;
    connection.onMessage((data) => {
      const frame = JSON.parse(String(data)) as { type: string; target?: unknown };
      if (frame.type === 'start') {
        starts.push({ url: connection.url(), target: frame.target });
        send({ type: 'state', state: 'listening', capabilities: { text: true } });
      }
      if (frame.type === 'audio') audioFrames += 1;
      if (frame.type === 'end') ends += 1;
    });
  });

  await page.addInitScript(() => {
    navigator.mediaDevices.getUserMedia = async () => {
      const audio = new AudioContext();
      const source = audio.createOscillator();
      const destination = audio.createMediaStreamDestination();
      source.connect(destination);
      source.start();
      (window as CaptureWindow).testMicrophoneTracks = destination.stream.getAudioTracks();
      await audio.resume();
      return destination.stream;
    };
  });
  await beforeNavigate?.(page);
  await page.goto('/g/game?mode=edit&test', { waitUntil: 'domcontentloaded' });
  await page.locator('.edit-workspace').getByRole('button', { name: 'Chat', exact: true }).click();
  const composer = page.locator('.edit-workspace-chat aiur-composer');
  const voice = page.getByRole('dialog', { name: 'Live voice' });
  return {
    composer,
    voice,
    tokens,
    starts,
    send,
    get ends() {
      return ends;
    },
    get audioFrames() {
      return audioFrames;
    },
    readMicrophone: () =>
      page.evaluate(() =>
        (window as CaptureWindow).testMicrophoneTracks?.map(({ enabled, readyState }) => ({ enabled, readyState })),
      ),
    async start() {
      const nextStart = starts.length + 1;
      await expect.poll(() => tokens.length).toBeGreaterThan(0);
      const dictate = composer.getByRole('button', { name: 'Dictate' });
      const switchToVoice = composer.getByRole('button', { name: 'Switch to voice conversation' });
      await expect(switchToVoice.or(dictate).first()).toBeVisible();
      if (!(await switchToVoice.isVisible())) await dictate.click();
      await switchToVoice.click();
      await expect(voice).toBeVisible();
      await expect.poll(() => starts.length).toBe(nextStart);
    },
  };
}
