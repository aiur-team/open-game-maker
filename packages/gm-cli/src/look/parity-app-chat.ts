import { EDITOR_FIXTURES, used } from './parity-app-editor.js';
import { overPicture } from './parity-app-game-pages.js';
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
const answerCalls = (page: Page, readTo?: string) =>
  page.evaluate((readTo) => {
    /*
     * An answer that is being spoken stays so. With `readTo`, answers are read through, and the one that holds it is
     * read up to there and stays, as a board shows a reply mid-sentence.
     */
    speechSynthesis.speak = (utterance) => {
      if (readTo === undefined) return;
      const at = utterance.text.indexOf(readTo);
      setTimeout(() =>
        at < 0
          ? utterance.onend?.(new SpeechSynthesisEvent('end', { utterance }))
          : utterance.onboundary?.(new SpeechSynthesisEvent('boundary', { utterance, charIndex: at })),
      );
    };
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
  }, readTo);
const say = (page: Page, frame: Said) => page.evaluate((said) => (window as unknown as CallWindow).say(said), frame);

/** Nothing is under the pointer and nothing has the focus. */
async function rest(page: Page) {
  await page.mouse.move(0, 0);
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
}

const editor = EDITOR_FIXTURES['editor-scenes']!;
const TOKEN = { token: 't', url: 'wss://voice.invalid', expires_at: '2099-01-01T00:00:00.000Z' };

type Turn = {
  message: string;
  reply: string | null;
  jobId?: string;
  admissionError?: string;
  admissionResetsAt?: string;
};
/** The game's own chat with what was said in it. The app reads on until nothing new comes. */
const MESSAGES = '/api/v1/games/g_cellar/conversation/messages';
const stored = (turn: Turn, seq: number, requestId = `said-${seq}`) => ({
  ...{ seq, id: `turn-${seq}`, requestId, sentAt: '2026-12-01T11:50:00Z', repliedAt: '2026-12-01T11:50:05Z' },
  ...{ proposal: null, jobId: null, ticket: null, admissionError: null, stopJobId: null, attachments: [] },
  ...turn,
});
const conversation = (turns: Turn[]) => {
  const messages = turns.map((turn, index) => stored(turn, index + 1));
  return {
    [MESSAGES]: { messages: [], nextAfter: turns.length },
    [`${MESSAGES}?branch=main&after=0`]: { messages, nextAfter: turns.length },
  };
};

/** The agent's answer to what is said in a call. */
const answers = (turns: Turn[]) => ({
  [MESSAGES]: ({ message, requestId }: { message: string; requestId: string }) => {
    const index = turns.findIndex((turn) => turn.message === message);
    return stored(turns[index]!, 100 + index, requestId);
  },
});

/** What VoiceLiveFull.dc.html has the creator say, and the agent's answers; the last one is still being spoken. */
const CALL: Turn[] = [
  { message: 'Make the torches warmer.', reply: 'Done. Every torch is a warmer orange now.' },
  {
    message: 'Can the torches flicker a bit more, like a real flame?',
    reply: "Sure. I'll add a soft flicker to every torch and send you a clip",
  },
];

async function startCall(page: Page, turns: Turn[], readTo?: string) {
  await page.locator('.ogm-board.ev').waitFor(timeout);
  await answerCalls(page, readTo);
  const composer = page.locator('.edit-workspace-chat aiur-composer');
  await page.clock.setFixedTime(NOW - 42_000);
  await composer.getByRole('button', { name: 'Voice', exact: true }).click(timeout);
  await composer.getByRole('button', { name: 'Talk live', exact: true }).click(timeout);
  await page.getByRole('dialog', { name: 'Live voice' }).waitFor(timeout);
  for (const { message, reply } of turns) {
    await say(page, { type: 'transcript', kind: 'final', turn_id: message, text: message });
    if (reply) await page.getByRole('dialog', { name: 'Live voice' }).getByText(reply).waitFor(timeout);
  }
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
/** The conversation opens from its message bar; the boards show the game's picture above it. */
async function openChat(page: Page) {
  await page.locator('.ogm-board.ev').waitFor(timeout);
  /* On a computer only a sent message opens it, and one that is open stays open: it opens in a narrower window. */
  const size = page.viewportSize()!;
  if (size.width >= 1024) await page.setViewportSize({ ...size, width: 1000 });
  await page.locator('.edit-workspace-chat aiur-composer textarea').click(timeout);
  await page.locator('.edit-workspace-chat .chat-head').waitFor(timeout);
  if (size.width >= 1024) await page.setViewportSize(size);
  await page.addStyleTag({
    content: `.edit-workspace-game::after{content:'';position:absolute;inset:0;background:url('/_blob/${VALLEY}') center/cover}`,
  });
  await rest(page);
}

/** The game's own chat with a request in it, and how far the agent is with it. */
const chat = (stageText: string, arrive: AppFixture['arrive']): AppFixture => ({
  ...editor,
  /* Read when asked: the editor's own answers hold a picture, which an installed tool has no file of. */
  get get() {
    const job = { ...JOB, stageText };
    return {
      ...editor.get,
      '/api/v1/jobs': { jobs: [job] },
      [`/api/v1/jobs/${JOB.id}`]: job,
      ...conversation([ASKED]),
    };
  },
  post: { ...editor.post, '/api/v1/voice/dictation-token': TOKEN, ...answers(CHAT_CALL) },
  async arrive(page) {
    /* The working line breathes, and says "Starting…" until the agent's step is read. */
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await arrive(page);
    await page.locator('.edit-workspace-chat').getByText(`${stageText}…`, { exact: true }).waitFor(timeout);
  },
});
const ASKED: Turn = {
  message: 'The torches look too cold. Make them warmer.',
  reply: 'Two looks are on the way.',
  jobId: JOB.id,
};

/** VoiceLive.dc.html: what both sides said in the call. */
const CHAT_CALL: Turn[] = [
  { message: 'B, but a little less orange.', reply: 'Got it. B with the orange pulled back. Rendering now.' },
];
const SAYING = 'Can the torches flicker a bit more, like a real flame';

/** The chats and calls of a game's maker. */
export const CHAT_FIXTURES: Record<string, AppFixture> = {
  /* LimitReached.dc.html: the request that was refused is the newest, and nothing waits behind Menu. */
  'limit-reached': {
    ...editor,
    get get() {
      return {
        ...editor.get,
        '/api/v1/energy': {
          ...(editor.get!['/api/v1/energy'] as object),
          sources: [used('claude:max', 100), used('fal', 60)],
        },
        '/api/v1/me/tasks': { tasks: [], incomplete: false },
        ...conversation([
          {
            ...{ message: 'Make the torches warmer', reply: 'On it.', admissionError: 'energy_limit_reached' },
            admissionResetsAt: new Date(2026, 11, 3, 9).toISOString(),
          },
        ]),
      };
    },
    async arrive(page) {
      await page.locator('.ogm-board.ev').waitFor(timeout);
      await page.getByRole('dialog', { name: 'Out of Minerals' }).waitFor(timeout);
      await overPicture(page, VALLEY, '.res,.res *,.studio-menu-button,.studio-menu-button *');
      await rest(page);
    },
  },
  'voice-live-full': {
    ...editor,
    post: { ...editor.post, '/api/v1/voice/dictation-token': TOKEN, ...answers(CALL) },
    async arrive(page) {
      // VoiceLiveFull.dc.html dims "and send you a clip", which is still to be said.
      await startCall(page, CALL, 'and send');
      await overValley(page);
      await rest(page);
    },
  },
  'agent-chat': chat('Rendering two looks', openChat),
  'chat-live': chat('Rendering B', async (page) => {
    await openChat(page);
    await startCall(page, CHAT_CALL);
    await page.getByRole('button', { name: 'Back to chat' }).click(timeout);
    await say(page, { type: 'transcript', kind: 'partial', turn_id: 'last', text: SAYING });
    await rest(page);
  }),
};
