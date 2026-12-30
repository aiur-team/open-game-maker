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

/** Nothing is under the pointer and nothing has the focus. */
async function rest(page: Page) {
  await page.mouse.move(0, 0);
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
}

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

async function startCall(page: Page, said: Said[]) {
  await page.locator('.ogm-board.ev').waitFor(timeout);
  await answerCalls(page);
  const composer = page.locator('.edit-workspace-chat aiur-composer');
  await page.clock.setFixedTime(NOW - 42_000);
  await composer.getByRole('button', { name: 'Voice', exact: true }).click(timeout);
  await composer.getByRole('button', { name: 'Talk live', exact: true }).click(timeout);
  await page.getByRole('dialog', { name: 'Live voice' }).waitFor(timeout);
  for (const frame of said) await say(page, frame);
  await page.clock.setFixedTime(NOW);
  await page.getByText('0:42').waitFor(timeout);
}

/** The board's screen under the call is its picture alone, 40 px larger than the screen on every side. */
const overValley = (page: Page) =>
  page.addStyleTag({
    content: `#root{opacity:0}body::before{content:'';position:fixed;inset:-40px;background:url('/_blob/${VALLEY}') center/cover}`,
  });

const JOB = {
  id: 'j_torches',
  gameId: 'g_cellar',
  branchId: 'main',
  creatorId: 'u1',
  kind: 'feature',
  complexity: 3,
  state: 'running',
  pausedReason: null,
  start: 'now',
  startAt: null,
  slot: 'edit',
  plan: {
    title: 'Warmer torches',
    summary: 'Make the torches warmer.',
    scope: { included: ['torches'], excluded: [] },
    tickets: [{ key: 'OGM-1', skills: [], dependsOn: [], acceptanceCriteria: ['The torches are warmer.'] }],
  },
  reservation: { sizeClass: 'medium', confidence: 'low' },
  reservationUnits: 4,
  usageUnits: 1.5,
  reservationUsedPercent: 38,
  aiurRepo: null,
  aiurIssueNumber: null,
  idempotencyKey: null,
  createdAt: '2026-12-01T11:50:00Z',
  updatedAt: '2026-12-01T11:58:00Z',
  terminalAt: null,
  stage: 'building',
  stageText: 'Rendered two looks',
  progressPercent: 50,
};
/* A board's picture by its own 32 characters twice, as the app takes no shorter name. */
const LOOK = `sha256:${VALLEY}${VALLEY}`;
const message = (id: string, kind: string, more: object) => ({
  id,
  job_id: JOB.id,
  at: '2026-12-01T11:55:00Z',
  actor: 'agent',
  kind,
  ...more,
});
const look = (index: number) =>
  message(`look-${index}`, 'image', {
    text: `Look ${'AB'[index]}`,
    media: { id: LOOK, width: 640, height: 640 },
  });

/** AgentChat.dc.html: a request the agent works on, and the two looks it asks about. */
const TALK = [
  look(0),
  look(1),
  message('m_1', 'text', { actor: 'creator', text: 'The torches look too cold. Make them warmer.' }),
  message('m_2', 'progress', { actor: 'system', text: 'Found the torch light settings' }),
  message('m_3', 'progress', { actor: 'system', text: 'Rendered two looks' }),
  message('m_4', 'command', {
    text: 'Which one?',
    command: {
      decision_id: 'dec_0000000000000001',
      question: 'Which one?',
      options: [
        { id: 'a', label: 'A', media_id: 'look-0' },
        { id: 'b', label: 'B', media_id: 'look-1' },
      ],
      status: 'answered',
      option_id: 'b',
    },
  }),
];

/** The conversation opens from its message bar; the boards show the game's picture above it. */
async function openChat(page: Page) {
  await page.locator('.ogm-board.ev').waitFor(timeout);
  await page.locator('.edit-workspace-chat aiur-composer textarea').click(timeout);
  await page.locator('.edit-workspace-chat .chat-head').waitFor(timeout);
  await page.addStyleTag({
    content: `.edit-workspace-game::after{content:'';position:absolute;inset:0;background:url('/_blob/${VALLEY}') center/cover}
.ogm-choice-media img{filter:sepia(.35) saturate(1.3) brightness(1.05)}[aria-label=B] .ogm-choice-media img{filter:sepia(.6) saturate(1.6) hue-rotate(-12deg)}`,
  });
  await rest(page);
}

/** A chat of the agent at work on the request. */
const chat = (messages: object[], arrive: AppFixture['arrive']): AppFixture => ({
  ...editor,
  /* Read when asked: the editor's own answers hold a picture, which an installed tool has no file of. */
  get get() {
    return { ...editor.get, '/api/v1/jobs': { jobs: [JOB] } };
  },
  post: { ...editor.post, '/api/v1/voice/dictation-token': TOKEN },
  streams: { ...editor.streams, [`/api/v1/jobs/${JOB.id}/chat`]: messages },
  arrive,
});

/** VoiceLive.dc.html: what both sides said in the call, and what the creator is saying. */
const CHAT_CALL: Said[] = [
  { type: 'transcript', kind: 'final', text: 'B, but a little less orange.' },
  { type: 'agent_text', turn_id: 'reply', text: 'Got it. B with the orange pulled back. Rendering now.', final: true },
  { type: 'transcript', kind: 'final', text: 'Can the torches flicker a bit more, like a real flame?' },
];

/** ComposerCost.dc.html and ComposerCostOver.dc.html: what the next request costs, before it is sent. */
const cost = (allowance: object): AppFixture => ({
  ...editor,
  post: {
    ...editor.post,
    '/api/v1/budget/estimate': { sizeClass: 'small', confidence: 'medium', fits: true, rangeUnits: [1, 2], allowance },
  },
  async arrive(page) {
    await openChat(page);
    await page
      .locator('.edit-workspace-chat aiur-composer textarea')
      .fill('Make the torches flicker like real flames', timeout);
    await page.locator('.glass-composer-cost').first().waitFor(timeout);
    await rest(page);
  },
});

/** The chats and calls of a game's maker. */
export const CHAT_FIXTURES: Record<string, AppFixture> = {
  'voice-live-full': {
    ...editor,
    post: { ...editor.post, '/api/v1/voice/dictation-token': TOKEN },
    async arrive(page) {
      await startCall(page, CALL);
      await overValley(page);
      await rest(page);
    },
  },
  'agent-chat': chat(TALK, openChat),
  'chat-live': chat([TALK[2]!, TALK[4]!], async (page) => {
    await openChat(page);
    await startCall(page, CHAT_CALL);
    await page.getByRole('button', { name: 'Back to chat' }).click(timeout);
    await rest(page);
  }),
  'chat-cost': cost({ rangePercent: [2, 4], remainingPercent: 60, overBalance: false }),
  'chat-cost-over': cost({ rangePercent: [9, 12], remainingPercent: 8, overBalance: true }),
};
