import { readFileSync } from 'node:fs';

import {
  chatSendPath,
  gameChatScope,
  matchesChatScope,
  openChatSurface,
  revealChatSurface,
  type ChatTarget,
} from './qa-chat-surfaces.js';
import { disableBackdropFilter } from './qa-play-frame-rate.js';
import { CLIPS, installFakeMic, startVoiceConversation, tallyFrames } from './qa-voice-e2e.js';
import { finishVoiceLiveCall } from './qa-voice-live.js';

type Browser = Awaited<ReturnType<typeof import('@ogm/gm-verify').launch>>;
type Context = Awaited<ReturnType<Browser['newContext']>>;
type Page = Awaited<ReturnType<Context['newPage']>>;
type VoiceWindow = Window & { __ogmFakeMic: { play(name: string): Promise<void> }; __ogmSpokenReplies: string[] };
type SavedTurn = {
  requestId: string;
  message: string;
  reply: string;
  jobId?: string | null;
  stopJobId?: string | null;
  proposal?: unknown;
};
const TIMEOUT = 90_000;

function normalized(text: string): string {
  return text
    .toLocaleLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

/** The fixture is a question, never a request to edit a real game. */
export function isEditorVoicePhrase(value: unknown): boolean {
  return typeof value === 'string' && normalized(value) === 'hello can you hear me';
}

export function editorReplyWasSpoken(reply: string, spoken: readonly string[]): boolean {
  const expected = normalized(reply);
  return Boolean(expected) && ` ${normalized(spoken.join(' '))} `.includes(` ${expected} `);
}

function observeReplies() {
  const completed: string[] = [];
  Object.defineProperty(window, '__ogmSpokenReplies', { value: completed });
  if (typeof speechSynthesis === 'undefined') return;
  const speak = speechSynthesis.speak.bind(speechSynthesis);
  speechSynthesis.speak = (utterance) => {
    if (utterance.volume > 0) utterance.addEventListener('end', () => completed.push(utterance.text), { once: true });
    speak(utterance);
  };
}

export async function prepareEditorVoice(context: Context): Promise<void> {
  const clips = { talk: readFileSync(new URL(`../qa/voice-e2e/${CLIPS.talk}`, import.meta.url)).toString('base64') };
  await context.addInitScript(installFakeMic, clips);
  await context.addInitScript(observeReplies);
  await context.addInitScript(disableBackdropFilter);
}

async function awaitCheck(check: () => boolean | Promise<boolean>, failure: string) {
  const end = Date.now() + TIMEOUT;
  while (!(await check())) {
    if (Date.now() >= end) throw new Error(failure);
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
}

async function reloadVoiceTurn(page: Page, origin: string, target: ChatTarget, turn: SavedTurn): Promise<void> {
  const path = chatSendPath(target);
  const [history, reopened] = await Promise.all([
    page.waitForResponse(
      async (response) => {
        const url = new URL(response.url());
        if (
          response.request().method() !== 'GET' ||
          !response.ok() ||
          url.origin !== origin ||
          url.pathname !== path ||
          !matchesChatScope(url, target)
        )
          return false;
        const data = (await response.json().catch(() => null)) as { messages?: SavedTurn[] } | null;
        return Boolean(
          data?.messages?.some((saved) => saved.requestId === turn.requestId && saved.reply === turn.reply),
        );
      },
      { timeout: TIMEOUT },
    ),
    (async () => {
      const reloaded = await page.reload({ waitUntil: 'domcontentloaded', timeout: TIMEOUT });
      if (!reloaded?.ok()) throw new Error('the chat page did not reload after the call');
      return revealChatSurface(page, target);
    })(),
  ]);
  if (!history.ok()) throw new Error('the private spoken turn was not retained');
  await Promise.all([
    reopened
      .locator('.build-chat-row.text.creator')
      .filter({ hasText: turn.message })
      .last()
      .waitFor({ timeout: TIMEOUT }),
    reopened.locator('.build-chat-row.text.agent').filter({ hasText: turn.reply }).last().waitFor({ timeout: TIMEOUT }),
  ]);
}

/** One live turn in a private game chat: the editor, the chat opened while playing or a finished task. */
export async function checkEditorVoice(
  page: Page,
  config: { origin: string; target: ChatTarget },
  arm: () => void,
  still: (name: string) => Promise<void>,
): Promise<number> {
  if (!gameChatScope(config.target)) throw new Error('live voice check requires a private game chat');
  const path = chatSendPath(config.target);
  const frames: string[] = [];
  page.on('websocket', (socket) => {
    const url = new URL(socket.url());
    if (!url.pathname.endsWith('/ws/voice') || url.searchParams.get('mode') === 'dictate') return;
    socket.on('framereceived', ({ payload }) => {
      if (typeof payload === 'string') frames.push(payload);
    });
  });
  const [thread] = await Promise.all([
    openChatSurface(page, config.origin, config.target),
    page
      .waitForResponse(
        (response) => {
          if (response.request().method() !== 'POST' || new URL(response.url()).pathname !== '/api/v1/voice/token')
            return false;
          try {
            return response.request().postDataJSON()?.target?.kind === 'game_conversation';
          } catch {
            return false;
          }
        },
        { timeout: TIMEOUT },
      )
      .then((response) => {
        if (!response.ok()) throw new Error(`private voice probe returned HTTP ${response.status()}`);
      }),
  ]);
  await thread.getByText('Loading conversation…', { exact: true }).waitFor({ state: 'hidden', timeout: TIMEOUT });
  await startVoiceConversation(thread);
  const live = page.getByRole('dialog', { name: 'Live voice', exact: true });
  await live.waitFor({ timeout: TIMEOUT });
  await awaitCheck(() => tallyFrames(frames).states.includes('listening'), 'live voice never reached listening');

  // Prevent an unrelated old reply from satisfying the completed-speech assertion.
  await page.evaluate(() => ((window as unknown as VoiceWindow).__ogmSpokenReplies.length = 0));
  const response = page.waitForResponse(
    (item) => {
      const url = new URL(item.url());
      return (
        item.request().method() === 'POST' &&
        url.origin === config.origin &&
        url.pathname === path &&
        matchesChatScope(url, config.target)
      );
    },
    { timeout: TIMEOUT },
  );
  arm();
  const started = Date.now();
  const [sent] = await Promise.all([
    response,
    page.evaluate(() => (window as unknown as VoiceWindow).__ogmFakeMic.play('talk')),
  ]);
  if (!sent.ok()) throw new Error(`private spoken turn returned HTTP ${sent.status()}`);
  const turn = (await sent.json()) as SavedTurn;
  if (!isEditorVoicePhrase(turn.message) || typeof turn.reply !== 'string' || !turn.reply.trim() || !turn.requestId)
    throw new Error('private conversation did not answer the complete spoken question');
  if (turn.jobId || turn.stopJobId || turn.proposal) throw new Error('the spoken question changed or proposed work');
  const replyMs = Date.now() - started;
  await awaitCheck(async () => {
    const spoken = await page.evaluate(() => (window as unknown as VoiceWindow).__ogmSpokenReplies);
    return editorReplyWasSpoken(turn.reply, spoken);
  }, 'the actual private conversation reply did not finish speaking');
  const tally = tallyFrames(frames);
  if (
    !tally.finalTranscripts.some(isEditorVoicePhrase) ||
    tally.errors.length ||
    tally.agentAudioFrames ||
    tally.agentText.length
  )
    throw new Error('private voice received incomplete input, socket errors or a provider-generated reply');
  await finishVoiceLiveCall(live, thread, TIMEOUT, () => still('voice'));
  await still('voice-stopped');
  await reloadVoiceTurn(page, config.origin, config.target, turn);
  await still('voice-history');
  return replyMs;
}
