import { EDITOR_FIXTURES } from './parity-app-editor.js';
import type { AppFixture } from './parity-app-logo.js';

type Page = Parameters<AppFixture['arrive']>[0];
const timeout = { timeout: 10_000 };

/** The picture of the game behind the boards' chats and calls. */
const VALLEY = '1f72e615416034c1804c3659c388f6d7';
/** When the check takes its picture; the boards' call has been going for 42 seconds by then. */
const NOW = Date.parse('2026-12-01T12:00:00Z');

type Said = Record<string, unknown> & { type: string };
type CallWindow = Window & { say(frame: Said): void };

/** A microphone that hears nothing and a voice service of our own, which says what `say` is given. */
const answerCalls = (page: Page) =>
  page.evaluate(() => {
    navigator.mediaDevices.getUserMedia = () =>
      Promise.resolve(new AudioContext().createMediaStreamDestination().stream);
    window.WebSocket = class extends EventTarget {
      static readonly CONNECTING = 0;
      static readonly OPEN = 1;
      readyState = 1;
      constructor() {
        super();
        (window as unknown as CallWindow).say = (frame) => {
          const data = JSON.stringify({ v: 1, ...frame });
          this.dispatchEvent(new MessageEvent('message', { data }));
        };
        setTimeout(() => this.dispatchEvent(new Event('open')));
      }
      send(data: string) {
        const { type } = JSON.parse(data) as Said;
        const { say } = window as unknown as CallWindow;
        /* Talk live ends the dictation it starts from. */
        if (type === 'commit') {
          setTimeout(() => say({ type: 'transcript', kind: 'final', text: '' }));
          setTimeout(() => say({ type: 'ended' }));
        }
        if (type === 'start') setTimeout(() => say({ type: 'state', state: 'listening' }));
      }
      close() {}
    } as unknown as typeof WebSocket;
  });
const say = (page: Page, frame: Said) => page.evaluate((said) => (window as unknown as CallWindow).say(said), frame);

const editor = EDITOR_FIXTURES['editor-scenes']!;
const TOKEN = { token: 't', url: 'wss://voice.invalid', expires_at: '2099-01-01T00:00:00.000Z' };

/** What VoiceLiveFull.dc.html has both sides say; the last reply is still being spoken. */
const CALL: Said[] = [
  { type: 'transcript', kind: 'final', text: 'Make the torches warmer.' },
  { type: 'agent_text', turn_id: '1', text: 'Done. Every torch is a warmer orange now.', final: true },
  { type: 'transcript', kind: 'final', text: 'Can the torches flicker a bit more, like a real flame?' },
  { type: 'state', state: 'speaking' },
  { type: 'agent_text', turn_id: '2', text: "Sure. I'll add a soft flicker to every torch", final: false },
  { type: 'agent_text', turn_id: '2', text: ' and send you a clip', final: false },
];

async function startCall(page: Page) {
  await page.locator('.ogm-board.ev').waitFor(timeout);
  await answerCalls(page);
  const composer = page.locator('.edit-workspace-chat aiur-composer');
  await page.clock.setFixedTime(NOW - 42_000);
  await composer.getByRole('button', { name: 'Voice', exact: true }).click(timeout);
  await composer.getByRole('button', { name: 'Talk live', exact: true }).click(timeout);
  await page.getByRole('dialog', { name: 'Live voice' }).waitFor(timeout);
  for (const frame of CALL) await say(page, frame);
  await page.clock.setFixedTime(NOW);
  await page.getByText('0:42').waitFor(timeout);
}

/** The board's screen under the call is its picture alone, 40 px larger than the screen on every side. */
const overValley = (page: Page) =>
  page.addStyleTag({
    content: `#root{opacity:0}body::before{content:'';position:fixed;inset:-40px;background:url('/_blob/${VALLEY}') center/cover}`,
  });

/** The chats and calls of a game's maker. */
export const CHAT_FIXTURES: Record<string, AppFixture> = {
  'voice-live-full': {
    ...editor,
    post: { ...editor.post, '/api/v1/voice/dictation-token': TOKEN },
    async arrive(page) {
      await startCall(page);
      await overValley(page);
      await page.mouse.move(0, 0);
      await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    },
  },
};
