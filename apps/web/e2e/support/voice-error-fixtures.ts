import type { Page } from '@playwright/test';

export async function installComposerVoiceErrorFixtures(page: Page): Promise<void> {
  await page.addInitScript(() => {
    let denyFirstRequest = true;
    navigator.mediaDevices.getUserMedia = async () => {
      if (denyFirstRequest) {
        denyFirstRequest = false;
        throw new DOMException('denied', 'NotAllowedError');
      }
      const audio = new AudioContext();
      const destination = audio.createMediaStreamDestination();
      await audio.resume();
      return destination.stream;
    };
  });
  await page.route('**/api/v1/voice/token', (route) => route.fulfill({ status: 403, json: { error: 'forbidden' } }));
  await page.route('**/api/v1/voice/dictation-token', (route) =>
    route.fulfill({ json: { token: 'dictation-token', url: 'wss://dictation.example.test/session' } }),
  );
  await page.routeWebSocket('wss://dictation.example.test/**', (socket) => {
    socket.onMessage((message) => {
      if (JSON.parse(String(message)).type !== 'commit') return;
      socket.send(JSON.stringify({ v: 1, type: 'transcript', kind: 'final', text: '' }));
      socket.send(JSON.stringify({ v: 1, type: 'ended' }));
    });
  });
}
