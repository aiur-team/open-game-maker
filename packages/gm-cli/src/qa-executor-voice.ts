import { mkdirSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';

import {
  CLIPS,
  CLIP_SECONDS,
  cancelFailedDictation,
  dictateOn,
  dictationAttemptHealth,
  endVoiceConversation,
  installFakeMic,
  startVoiceConversation,
  tallyFrames,
  type VoiceE2eConfig,
  type VoiceE2eResult,
  type VoiceStep,
} from './qa-voice-e2e.js';
import { disableBackdropFilter } from './qa-play-frame-rate.js';
import { openVoiceRecording, writeVoiceReport, type VoiceEvidence } from './qa-voice-recording.js';
import {
  executorRoundTrip,
  hasExecutorHandshake,
  MESSAGE_PATH,
  watchExecutorPage,
  type JournalTurn,
} from './qa-executor-voice-frames.js';

export { executorRoundTrip, hasExecutorHandshake } from './qa-executor-voice-frames.js';

type Browser = Awaited<ReturnType<(typeof import('@ogm/gm-verify'))['launch']>>;
type StepName = 'executor-text' | 'executor-dictation' | 'executor-two-way';
type SpeechProbeWindow = Window & { __ogmSpokenReplies: string[] };

function observeSpokenReplies() {
  const completed: string[] = [];
  Object.defineProperty(window, '__ogmSpokenReplies', { value: completed });
  if (typeof speechSynthesis === 'undefined') return;
  const speak = speechSynthesis.speak.bind(speechSynthesis);
  speechSynthesis.speak = (utterance) => {
    if (utterance.volume > 0) utterance.addEventListener('end', () => completed.push(utterance.text), { once: true });
    speak(utterance);
  };
}

/** Runs only against a QA-owned Executor thread. Never grants the QA account owner access. */
export async function executorVoiceE2e(browser: Browser, config: VoiceE2eConfig): Promise<VoiceE2eResult> {
  mkdirSync(config.out, { recursive: true });
  const report = join(config.out, 'executor-voice-e2e.json');
  rmSync(report, { force: true });
  const clips = Object.fromEntries(
    Object.entries(CLIPS).map(([name, file]) => [
      name,
      readFileSync(new URL(`../qa/voice-e2e/${file}`, import.meta.url)).toString('base64'),
    ]),
  );
  const { context, finish } = await openVoiceRecording(
    browser,
    config.out,
    config.browser === 'webkit',
    'executor-voice-e2e.webm',
  );
  const steps: VoiceStep[] = [];
  const stills: string[] = [];
  const frames: string[] = [];
  const dictationSockets: string[][] = [];
  const cost = { characters: null, audioSentSeconds: 0, callSeconds: 0 };
  const wait = config.timeoutMs ?? 60_000;
  let started: number | undefined;
  let recordedPage: Awaited<ReturnType<typeof context.newPage>> | undefined;
  let recording: VoiceEvidence;
  let observations: ReturnType<typeof watchExecutorPage> | undefined;
  try {
    if (config.browser !== 'webkit')
      await context.grantPermissions(['local-network-access'], { origin: config.origin });
    await context.addCookies([{ ...config.cookie, url: config.origin }]);
    await context.addInitScript(installFakeMic, clips);
    await context.addInitScript(observeSpokenReplies);
    if (config.browser === 'webkit') await context.addInitScript(disableBackdropFilter);
    const page = (recordedPage = await context.newPage());
    const turns = new Map<string, JournalTurn>();
    observations = watchExecutorPage(page, turns, frames, dictationSockets);
    const step = async (name: StepName, run: () => Promise<string>) => {
      try {
        const detail = await run();
        const file = join(config.out, `${name}.png`);
        await page.screenshot({ path: file });
        stills.push(file);
        steps.push({ name, ok: true, detail });
      } catch (error) {
        if (name === 'executor-dictation') await cancelFailedDictation(page.getByRole('dialog', { name: 'Executor' }));
        steps.push({ name, ok: false, failure: error instanceof Error ? error.message : String(error) });
      }
    };
    const until = async (check: () => Promise<boolean> | boolean) => {
      const deadline = Date.now() + wait;
      do {
        if (await check()) return true;
        await new Promise((resolve) => setTimeout(resolve, 250));
      } while (Date.now() < deadline);
      return false;
    };
    await page.goto(`${config.origin}/all`, { waitUntil: 'load', timeout: 60_000 });
    await page.getByRole('button', { name: 'Open the Executor chat' }).first().click({ timeout: 20_000 });
    const dialog = page.getByRole('dialog', { name: 'Executor' });
    const journal = dialog.getByRole('log', { name: '', exact: true });
    const replyRows = journal.locator('.build-chat-row.text.agent');
    const liveMarker = `QA-${config.stamp}-live`;
    const awaitReply = async (marker: string) => {
      if (!(await until(async () => (await replyRows.filter({ hasText: marker }).count()) > 0)))
        throw new Error('Executor reply for this smoke-test message did not appear');
    };
    await step('executor-text', async () => {
      const marker = `QA-${config.stamp}-text`;
      await dialog.getByRole('textbox').fill(`This is a QA chat check. Please reply with ${marker}.`);
      const [response] = await Promise.all([
        page.waitForResponse(
          (item) => new URL(item.url()).pathname === MESSAGE_PATH && item.request().method() === 'POST',
        ),
        dialog.getByRole('button', { name: 'Send', exact: true }).tap(),
      ]);
      if (!response.ok()) throw new Error('Executor text send failed');
      await awaitReply(marker);
      return 'Text sent and reply shown';
    });
    await step('executor-dictation', async () => {
      const before = dictationSockets.length;
      const marker = `QA-${config.stamp}-dictation`;
      const prefix =
        `This is a QA dictation check. The dictated phrase is sample text. Please reply with ${marker}. ` +
        `For the next QA check, wait until I ask "Hello, can you hear me?" before replying with ${liveMarker}. ` +
        'Do not include that second marker in this reply.';
      const textbox = dialog.getByRole('textbox');
      await textbox.fill(prefix);
      await textbox.evaluate((element) => {
        const input = element as HTMLTextAreaElement;
        input.setSelectionRange(input.value.length, input.value.length);
      });
      const text = await dictateOn(
        page,
        dialog,
        [MESSAGE_PATH],
        wait,
        () => {
          cost.audioSentSeconds += CLIP_SECONDS.dictate;
        },
        prefix,
      );
      if (!(await until(() => dictationAttemptHealth(dictationSockets.slice(before)))))
        throw new Error('Dictation socket did not settle cleanly');
      await awaitReply(marker);
      return text;
    });
    await step('executor-two-way', async () => {
      frames.length = 0;
      await page.evaluate(() => ((window as unknown as SpeechProbeWindow).__ogmSpokenReplies.length = 0));
      const previousPosition = Math.max(0, ...Array.from(turns.values(), (turn) => turn.pos ?? 0));
      started = Date.now();
      await startVoiceConversation(dialog);
      if (!(await until(() => hasExecutorHandshake(frames))))
        throw new Error('Executor voice never reported listening with text support');
      await page.evaluate(() =>
        (window as unknown as { __ogmFakeMic: { play(name: string): void } }).__ogmFakeMic.play('talk'),
      );
      cost.audioSentSeconds += CLIP_SECONDS.talk;
      const complete = await until(async () =>
        executorRoundTrip(
          frames,
          [...turns.values()].filter((turn) => (turn.pos ?? 0) > previousPosition),
          await replyRows.allTextContents(),
          await page.evaluate(() => (window as unknown as SpeechProbeWindow).__ogmSpokenReplies),
          liveMarker,
        ),
      );
      if (!complete) throw new Error('The spoken turn or matching Executor reply did not reach the thread and speech');
      await endVoiceConversation(dialog);
      cost.callSeconds = (Date.now() - started) / 1000;
      started = undefined;
      return 'Spoken turn reached the thread and the browser finished speaking the matching reply';
    });
  } finally {
    if (started !== undefined) cost.callSeconds = (Date.now() - started) / 1000;
    recording = await finish(recordedPage);
  }
  const result = { steps, cost, stills, ...recording };
  return {
    ...result,
    writeDeploymentVerdict: writeVoiceReport(report, {
      sha: config.deploymentSha,
      browser: config.browser,
      threadSource: observations?.threadSource() ?? 'unknown',
      ...result,
      frames: tallyFrames(frames),
    }),
  };
}

export function executorVoiceStepsPassed(steps: readonly VoiceStep[]): boolean {
  const required: StepName[] = ['executor-text', 'executor-dictation', 'executor-two-way'];
  return (
    steps.length === required.length && required.every((name, index) => steps[index]?.name === name && steps[index]?.ok)
  );
}
