import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { openRunningTicket, openTicketBuilds } from './qa-review-checks.js';
import { disableBackdropFilter } from './qa-play-frame-rate.js';

type Browser = Awaited<ReturnType<(typeof import('@ogm/gm-verify'))['launch']>>;
type Context = Awaited<ReturnType<Browser['newContext']>>;
type Page = Awaited<ReturnType<Awaited<ReturnType<Browser['newContext']>>['newPage']>>;
type Locator = ReturnType<Page['locator']>;

// The prod voice check (#879): as the QA creator, open a seeded ticket's chat on a phone, dictate a recorded clip
// into a fake microphone and see the words reach the chat, then hold a short voice session and
// check the final transcript and reply audio on the live socket. Everything after the seed uses the deployed path:
// the app, the API's tokens, the voice host and ElevenLabs.

/** Spoken by Piper's public-domain LJSpeech voice, 16 kHz mono; together 3.2 s, under the ticket's 10 s cap. */
export const CLIPS = { dictate: 'say.wav', talk: 'hello.wav' } as const;
export const CLIP_SECONDS = { dictate: 1.61, talk: 1.62 } as const;
/** Match the complete phrase so the smoke check catches a clipped opening. */
export const DICTATED = /\bmake\b.*\bthe\b.*\bsk(?:y|ies)\b.*\bblue\b/iu;
const SPOKEN = /\bhello[\s,.!?]+can you hear me\b/iu;
const MEDIA_DIR = new URL('../qa/voice-e2e/', import.meta.url);
const VIEWPORT = { width: 390, height: 844 };
export const IPHONE_UA =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/27.2 Mobile/15E148 Safari/604.1';
const TITLE = 'QA voice';
const QA_VOICE_TICKET = '879';
export const LABELS = {
  voice: 'Voice',
  send: 'Send',
  talkLive: 'Talk live',
  closeVoice: 'Close voice',
} as const;

async function startDictation(container: Locator) {
  await container.getByRole('button', { name: LABELS.voice, exact: true }).tap({ timeout: 20_000 });
}

export async function startVoiceConversation(container: Locator): Promise<void> {
  const timeout = { timeout: 20_000 };
  await startDictation(container);
  await container.getByRole('button', { name: LABELS.talkLive, exact: true, pressed: false }).tap(timeout);
  await container.getByRole('button', { name: LABELS.talkLive, exact: true, pressed: true }).waitFor(timeout);
}

export async function endVoiceConversation(dialog: Locator): Promise<void> {
  const close = dialog.getByRole('button', { name: LABELS.closeVoice, exact: true });
  await close.tap({ timeout: 20_000 });
  await close.waitFor({ state: 'hidden', timeout: 20_000 });
}

/** Release a failed one-way attempt so it cannot hide the next attempt's microphone. */
export async function cancelFailedDictation(dialog: Locator): Promise<void> {
  const cancel = dialog.getByRole('button', { name: LABELS.closeVoice, exact: true });
  if (await cancel.isVisible().catch(() => false)) await cancel.dispatchEvent('click').catch(() => undefined);
}

export type VoiceE2eConfig = {
  /** 'webkit' runs the iPhone engine with a phone's user agent; Chromium alone passed while Kevin's iPhone failed (#2284). */
  browser?: 'chromium' | 'webkit';
  origin: string;
  api: string;
  internalToken: string;
  cookie: { name: string; value: string };
  out: string;
  stamp: string;
  /** Reads the ElevenLabs account's used characters; absent when no key is configured. */
  usage?: () => Promise<number | null>;
  /** How long to wait for each voice step; prod runs keep the default. */
  timeoutMs?: number;
};

/** What crossed the voice socket, by the voice-client wire's frame types. */
export type VoiceTally = {
  states: string[];
  finalTranscripts: string[];
  agentText: string[];
  agentAudioFrames: number;
  agentAudioBytes: number;
  errors: string[];
};

type PlayedAudio = { key: string; seconds: number };

export type VoiceStep = {
  name: 'new-game-dictation' | 'dictation' | 'two-way' | 'executor-text' | 'executor-dictation' | 'executor-two-way';
  ok: boolean;
  failure?: string;
  detail?: string;
  url?: string;
};

export type VoiceCost = {
  characters: number | null;
  audioSentSeconds: number;
  callSeconds: number;
};

export type VoiceE2eResult = { steps: VoiceStep[]; cost: VoiceCost; stills: string[] };

export function voiceE2eStepsPassed(steps: readonly VoiceStep[]): boolean {
  return steps.length === 3 && steps.every((step) => step.ok);
}

/** Dictation must settle over the socket, not merely leave text in the composer. */
export function dictationSocketHealth(frames: readonly string[]): boolean {
  const decoded = frames.flatMap((raw) => {
    try {
      const value: unknown = JSON.parse(raw);
      return value && typeof value === 'object' ? [value as Record<string, unknown>] : [];
    } catch {
      return [];
    }
  });
  const final = decoded.findIndex(
    (frame) =>
      frame.type === 'transcript' &&
      frame.kind === 'final' &&
      typeof frame.text === 'string' &&
      Boolean(frame.text.trim()),
  );
  return (
    final >= 0 &&
    decoded.findIndex((frame) => frame.type === 'ended') > final &&
    !decoded.some((frame) => frame.type === 'error')
  );
}

export function dictationAttemptHealth(sockets: readonly (readonly string[])[]): boolean {
  return sockets.length === 1 && dictationSocketHealth(sockets[0]!);
}

export function tallyFrames(frames: readonly string[], audioAfterTranscript?: RegExp): VoiceTally {
  let countAudio = audioAfterTranscript === undefined;
  const tally: VoiceTally = {
    states: [],
    finalTranscripts: [],
    agentText: [],
    agentAudioFrames: 0,
    agentAudioBytes: 0,
    errors: [],
  };
  for (const raw of frames) {
    let frame: Record<string, unknown>;
    try {
      frame = JSON.parse(raw) as Record<string, unknown>;
    } catch {
      continue;
    }
    const text = typeof frame.text === 'string' ? frame.text : '';
    switch (frame.type) {
      case 'state':
        if (typeof frame.state === 'string') tally.states.push(frame.state);
        break;
      case 'transcript':
        if (frame.kind === 'final' && text) {
          tally.finalTranscripts.push(text);
          if (audioAfterTranscript?.test(text)) countAudio = true;
        }
        break;
      case 'agent_text':
        if (frame.final === true && text) tally.agentText.push(text);
        break;
      case 'agent_audio':
        if (countAudio && typeof frame.data_b64 === 'string' && frame.data_b64.length > 0) {
          tally.agentAudioFrames += 1;
          tally.agentAudioBytes += Math.floor((frame.data_b64.length * 3) / 4);
        }
        break;
      case 'error':
        tally.errors.push(typeof frame.code === 'string' ? frame.code : JSON.stringify(frame).slice(0, 120));
        break;
    }
  }
  return tally;
}

/** One-way: the complete clip's words reached the chat in order. */
export function dictationFailure(text: string): string | null {
  if (!text.trim()) return 'the dictated message was empty';
  if (!DICTATED.test(text)) return `the dictated message was "${text.slice(0, 80)}", not the clip's words`;
  return null;
}

function replyPlaybackSeconds(frames: readonly string[], played: readonly PlayedAudio[]): number {
  const greetingTurns = new Set<string>();
  const greeting = new Set<string>();
  const reply = new Set<string>();
  let heardCreator = false;
  for (const raw of frames) {
    let frame: Record<string, unknown> | null;
    try {
      frame = JSON.parse(raw) as Record<string, unknown> | null;
    } catch {
      continue;
    }
    if (frame?.type === 'transcript' && frame.kind === 'final' && typeof frame.text === 'string')
      heardCreator ||= SPOKEN.test(frame.text);
    if (frame?.type !== 'agent_text' && frame?.type !== 'agent_audio') continue;
    const turn = typeof frame.turn_id === 'string' ? frame.turn_id : undefined;
    if (!heardCreator && turn !== undefined) greetingTurns.add(turn);
    if (frame.type === 'agent_audio' && typeof frame.format === 'string' && typeof frame.data_b64 === 'string') {
      const fromGreeting = !heardCreator || (turn !== undefined && greetingTurns.has(turn));
      (fromGreeting ? greeting : reply).add(`${frame.format}:${frame.data_b64}`);
    }
  }
  // The player can still have greeting chunks queued when the reply starts arriving.
  return played.reduce((sum, { key, seconds }) => sum + (reply.has(key) && !greeting.has(key) ? seconds : 0), 0);
}

/** Ticket calls do not store transcripts. Check the final creator turn and playback of its reply audio. */
export function twoWayFailure(frames: readonly string[], played: readonly PlayedAudio[]): string | null {
  const tally = tallyFrames(frames, SPOKEN);
  const failures: string[] = [];
  if (tally.errors.length) failures.push(`the voice socket sent errors: ${tally.errors.join(', ')}`);
  if (!tally.finalTranscripts.some((text) => SPOKEN.test(text)))
    failures.push("the voice socket did not transcribe the creator's spoken turn");
  else if (tally.agentAudioFrames === 0) failures.push("no agent audio followed the creator's spoken turn");
  else if (replyPlaybackSeconds(frames, played) <= 0)
    failures.push('the agent audio arrived but the app played none of it');
  return failures.length ? failures.join('; ') : null;
}

/** The characters an ElevenLabs account has used this period, from its subscription; null when unreadable. */
export function elevenLabsUsage(apiKey: string, fetcher: typeof fetch = fetch): () => Promise<number | null> {
  return async () => {
    try {
      const response = await fetcher('https://api.elevenlabs.io/v1/user/subscription', {
        headers: { 'xi-api-key': apiKey },
        signal: AbortSignal.timeout(15_000),
      });
      if (!response.ok) return null;
      const body = (await response.json()) as { character_count?: unknown };
      return typeof body.character_count === 'number' ? body.character_count : null;
    } catch {
      return null;
    }
  };
}

export function costLine(cost: VoiceCost): string {
  const characters = cost.characters === null ? 'unknown' : String(cost.characters);
  return `cost elevenlabs characters=${characters} minutes=${(cost.callSeconds / 60).toFixed(2)} audio_sent_s=${cost.audioSentSeconds.toFixed(1)} call_s=${cost.callSeconds.toFixed(1)}`;
}

/**
 * Replaces the page's microphone with one that is silent until `__ogmFakeMic.play(name)`, then plays that clip once.
 * The app's own capture code reads it through `getUserMedia`, exactly as it reads a phone's microphone. It also records
 * completed playback by PCM data so the smoke can identify the actual reply.
 * It keeps Safari's audio-session rule, which Chromium lacks: the microphone is refused while
 * `navigator.audioSession.type` is neither 'auto' nor 'play-and-record' (#1325: 'playback' broke voice on iPhones).
 */
export function installFakeMic(clips: Record<string, string>): void {
  type Mic = {
    context?: AudioContext;
    destination?: MediaStreamAudioDestinationNode;
    played: string[];
    requested: number;
    playedSeconds: number;
    playedAudio: PlayedAudio[];
  };
  const mic: Mic = { played: [], requested: 0, playedSeconds: 0, playedAudio: [] };
  const ours = new WeakSet<AudioBufferSourceNode>();
  const cancelled = new WeakSet<AudioBufferSourceNode>();
  const stop = AudioBufferSourceNode.prototype.stop;
  AudioBufferSourceNode.prototype.stop = function (this: AudioBufferSourceNode, ...args: Parameters<typeof stop>) {
    cancelled.add(this);
    stop.apply(this, args);
  };
  const start = AudioBufferSourceNode.prototype.start;
  AudioBufferSourceNode.prototype.start = function (this: AudioBufferSourceNode, ...args: Parameters<typeof start>) {
    start.apply(this, args);
    // The client's audio unlock starts a one-sample silent buffer; only real audio (10 ms or more) counts.
    const buffer = this.buffer;
    if (ours.has(this) || !buffer || buffer.duration < 0.01) return;
    mic.playedSeconds += buffer.duration;
    if (buffer.numberOfChannels !== 1 || this.context.state !== 'running') return;
    this.addEventListener(
      'ended',
      () => {
        // Stopping a source during an interruption also fires `ended`.
        if (cancelled.has(this) || this.context.state !== 'running') return;
        // The player converts signed little-endian PCM to Float32. Recover the wire bytes from its buffer.
        let pcm = '';
        for (const value of buffer.getChannelData(0)) {
          const sample = Math.round(value * 32_768);
          pcm += String.fromCharCode(sample & 0xff, (sample >>> 8) & 0xff);
        }
        mic.playedAudio.push({ key: `pcm_${buffer.sampleRate}:${btoa(pcm)}`, seconds: buffer.duration });
      },
      { once: true },
    );
  };
  const ensure = () => {
    if (!mic.context) {
      mic.context = new AudioContext();
      mic.destination = mic.context.createMediaStreamDestination();
    }
    return { context: mic.context, destination: mic.destination! };
  };
  Object.defineProperty(window, '__ogmFakeMic', {
    value: {
      played: mic.played,
      get requested() {
        return mic.requested;
      },
      get playedSeconds() {
        return mic.playedSeconds;
      },
      playedAudio: mic.playedAudio,
      async play(name: string) {
        const { context, destination } = ensure();
        await context.resume();
        const bytes = Uint8Array.from(atob(clips[name]!), (char) => char.charCodeAt(0));
        const buffer = await context.decodeAudioData(bytes.buffer);
        const source = context.createBufferSource();
        ours.add(source);
        source.buffer = buffer;
        source.connect(destination);
        source.start();
        mic.played.push(name);
      },
    },
  });
  // Safari also loses the microphone when the session leaves recording while a capture is open: end the open tracks.
  const recordable = (type: string) => type === 'auto' || type === 'play-and-record';
  const open = new Set<MediaStreamTrack>();
  let sessionType = 'auto';
  const emulated = {
    get type() {
      return sessionType;
    },
    set type(value: string) {
      sessionType = value;
      if (recordable(value)) return;
      for (const track of open) track.stop();
      open.clear();
    },
  };
  const nav = navigator as Navigator & { audioSession?: { type: string } };
  if (!nav.audioSession) Object.defineProperty(nav, 'audioSession', { value: emulated });
  const session = nav.audioSession!;
  // On the prototype: WebKit can run this before the page's navigator.mediaDevices exists (a routed document).
  if (typeof MediaDevices === 'undefined') return;
  MediaDevices.prototype.getUserMedia = async () => {
    mic.requested += 1;
    if (!recordable(session.type)) {
      throw new DOMException('AudioSession category is not compatible with audio capture.', 'InvalidStateError');
    }
    const { context, destination } = ensure();
    await context.resume();
    // Each caller gets its own tracks: the app stops them when a capture ends, which must not mute the next capture.
    const tracks = destination.stream.getAudioTracks().map((track) => track.clone());
    for (const track of tracks) open.add(track);
    return new MediaStream(tracks);
  };
}

type FakeMic = { requested: number; playedAudio: PlayedAudio[]; play(name: string): Promise<void> };
// Page functions are serialized on their own, so each reaches the fake microphone through `window` itself.
type MicWindow = { __ogmFakeMic: FakeMic };

class StepFailed extends Error {}

async function internal(config: VoiceE2eConfig, path: string, init: RequestInit = {}) {
  const response = await fetch(`${config.api}/internal/qa${path}`, {
    ...init,
    headers: { 'content-type': 'application/json', 'x-ogm-internal': config.internalToken, ...init.headers },
    signal: AbortSignal.timeout(30_000),
  });
  const body = (await response.json().catch(() => ({}))) as Record<string, unknown>;
  if (!response.ok) throw new StepFailed(`${init.method ?? 'GET'} ${path} answered ${response.status}`);
  return body;
}

async function until(check: () => boolean | Promise<boolean>, timeoutMs: number): Promise<boolean> {
  const end = Date.now() + timeoutMs;
  for (;;) {
    if (await check()) return true;
    if (Date.now() > end) return false;
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
}

export async function openChat(page: Page, origin: string, title = TITLE): Promise<void> {
  const timeout = { timeout: 20_000 };
  await page.goto(`${origin}/all`, { waitUntil: 'load', timeout: 60_000 });
  await openTicketBuilds(page);
  await openRunningTicket(page, title);
  await page.getByRole('dialog', { name: title }).getByRole('button', { name: 'Conversation' }).click(timeout);
  await page
    .getByRole('dialog', { name: title })
    .and(page.locator('.conversation-dialog:not(.ticket-detail-dialog)'))
    .waitFor(timeout);
}

/** The route must use the seeded, dispatchless QA draft; never let a smoke run create real work. */
export async function openNewGameChat(page: Page, context: Context, origin: string, draftId: string): Promise<void> {
  let intercepted = false;
  await context.route('**/api/v1/game-drafts', async (route) => {
    if (route.request().method() !== 'POST') return route.continue();
    if (intercepted) return route.abort('blockedbyclient');
    intercepted = true;
    return route.fulfill({
      status: 201,
      contentType: 'application/json',
      body: JSON.stringify({ draftId, jobId: `draft:${draftId}`, status: 'open' }),
    });
  });
  await page.goto(`${origin}/new?step=talk`, { waitUntil: 'load', timeout: 60_000 });
  await page.locator('.talk-host aiur-composer').waitFor({ timeout: 20_000 });
  if (!intercepted) throw new StepFailed('New Game did not request its QA draft fixture');
}

export async function dictateOn(
  page: Page,
  container: Locator,
  messagePath: string,
  wait: number,
  onAudioSent: () => void,
  requiredPrefix = '',
): Promise<string> {
  const requestedBefore = await page.evaluate(() => (window as unknown as MicWindow).__ogmFakeMic.requested);
  await startDictation(container);
  await page.waitForFunction(
    (before) => (window as unknown as MicWindow).__ogmFakeMic.requested > before,
    requestedBefore,
    { timeout: wait },
  );
  await page.waitForTimeout(300);
  await page.evaluate(() => (window as unknown as MicWindow).__ogmFakeMic.play('dictate'));
  onAudioSent();
  await page.waitForTimeout(CLIP_SECONDS.dictate * 1000 + 800);
  const [response] = await Promise.all([
    page.waitForResponse((item) => new URL(item.url()).pathname === messagePath && item.request().method() === 'POST', {
      timeout: wait,
    }),
    container.getByRole('button', { name: LABELS.send, exact: true }).tap({ timeout: 20_000 }),
  ]);
  if (!response.ok()) throw new StepFailed(`the dictated message send answered ${response.status()}`);
  const body = response.request().postDataJSON() as { text?: unknown } | null;
  const text = typeof body?.text === 'string' ? body.text : '';
  if (!text.startsWith(requiredPrefix)) throw new StepFailed('the dictated message lost its reply marker');
  const failure = dictationFailure(text.slice(requiredPrefix.length).trim());
  if (failure) throw new StepFailed(failure);
  return text;
}

export async function voiceE2e(browser: Browser, config: VoiceE2eConfig): Promise<VoiceE2eResult> {
  mkdirSync(config.out, { recursive: true });
  const wait = config.timeoutMs ?? 30_000;
  const run = config.stamp;
  const stills: string[] = [];
  const steps: VoiceStep[] = [];
  const liveSockets: string[][] = [];
  const dictationSockets: string[][] = [];
  const cost: VoiceCost = { characters: null, audioSentSeconds: 0, callSeconds: 0 };
  let callStarted: number | undefined;
  const clips = Object.fromEntries(
    Object.entries(CLIPS).map(([name, file]) => [name, readFileSync(new URL(file, MEDIA_DIR)).toString('base64')]),
  );
  const before = (await config.usage?.()) ?? null;
  const webkit = config.browser === 'webkit';
  const context = await browser.newContext({
    viewport: VIEWPORT,
    deviceScaleFactor: 2,
    hasTouch: true,
    // WebKit does not route a service worker's requests, so the draft fixture below would miss and a real draft
    // (with real aiur work) would be created on prod: keep the app's worker out of the check.
    ...(webkit ? { isMobile: true, userAgent: IPHONE_UA, serviceWorkers: 'block' as const } : {}),
  });
  try {
    // The host resolves its Funnel name to a local Tailnet address. Headless Chromium cannot accept the local-network
    // permission prompt, so grant it for this QA app origin as a user would when connecting to that address.
    if (!webkit) await context.grantPermissions(['local-network-access'], { origin: config.origin });
    // A dead run's build would list beside this one; the seed replaces it.
    const fixture = await internal(config, '/voice-fixtures', { method: 'POST', body: JSON.stringify({ run }) });
    if (typeof fixture.draftId !== 'string' || typeof fixture.gameId !== 'string')
      throw new StepFailed('voice fixture did not return the draft and game IDs');
    await context.addCookies([{ ...config.cookie, url: config.origin }]);
    await context.addInitScript(installFakeMic, clips);
    // Software WebKit drawing the glass on a loaded host starves the page, so taps never settle (#2131).
    if (webkit) await context.addInitScript(disableBackdropFilter);
    const page = await context.newPage();
    page.on('websocket', (socket) => {
      if (!socket.url().includes('/ws/voice')) return;
      const frames: string[] = [];
      const sockets = new URL(socket.url()).searchParams.get('mode') === 'dictate' ? dictationSockets : liveSockets;
      sockets.push(frames);
      socket.on('framereceived', ({ payload }) => {
        if (typeof payload === 'string') frames.push(payload);
      });
    });
    const still = async (label: string) => {
      const file = join(config.out, `voice-${stills.length + 1}-${label}.png`);
      await page.screenshot({ path: file });
      stills.push(file);
    };
    const failed = async (name: VoiceStep['name'], error: unknown) => {
      const url = page.url();
      let failure = error instanceof Error ? error.message : String(error);
      try {
        await still(`${name}-failure`);
      } catch (captureError) {
        failure += `\nScreenshot failed: ${String(captureError)}`;
      }
      steps.push({ name, ok: false, failure, url });
    };
    const dialog = page
      .getByRole('dialog', { name: TITLE })
      .and(page.locator('.conversation-dialog:not(.ticket-detail-dialog)'));
    let reopenForVoice = false;

    try {
      await openNewGameChat(page, context, config.origin, fixture.draftId);
      const firstSocket = dictationSockets.length;
      const text = await dictateOn(
        page,
        page.locator('.talk-host'),
        `/api/v1/jobs/${encodeURIComponent(`draft:${fixture.draftId}`)}/chat`,
        wait,
        () => {
          cost.audioSentSeconds += CLIP_SECONDS.dictate;
        },
      );
      if (!(await until(() => dictationAttemptHealth(dictationSockets.slice(firstSocket)), wait)))
        throw new StepFailed('dictation socket did not settle cleanly');
      await still('new-game-dictation');
      steps.push({ name: 'new-game-dictation', ok: true, detail: text });
    } catch (error) {
      await cancelFailedDictation(page.locator('.talk-host'));
      await failed('new-game-dictation', error);
    }

    try {
      await openChat(page, config.origin);
      const firstSocket = dictationSockets.length;
      // Activity opens the fixture's ticket conversation for the QA account, whose job list is hidden.
      const text = await dictateOn(
        page,
        dialog,
        `/api/v1/games/${encodeURIComponent(fixture.gameId)}/tickets/${QA_VOICE_TICKET}/conversation`,
        wait,
        () => {
          cost.audioSentSeconds += CLIP_SECONDS.dictate;
        },
      );
      if (!(await until(() => dictationAttemptHealth(dictationSockets.slice(firstSocket)), wait)))
        throw new StepFailed('dictation socket did not settle cleanly');
      await still('dictation');
      steps.push({ name: 'dictation', ok: true, detail: text });
    } catch (error) {
      await cancelFailedDictation(dialog);
      reopenForVoice = true;
      await failed('dictation', error);
    }

    try {
      if (reopenForVoice || !(await dialog.isVisible())) await openChat(page, config.origin);
      liveSockets.length = 0;
      callStarted = Date.now();
      await startVoiceConversation(dialog);
      const listening = await until(() => tallyFrames(liveSockets.flat()).states.includes('listening'), wait);
      if (!listening)
        throw new StepFailed(
          `the session never reached listening (states: ${tallyFrames(liveSockets.flat()).states.join(', ') || 'none'})`,
        );
      // A new socket can play its own greeting after the previous socket delivered the transcript.
      const spokenSocket = () =>
        liveSockets.find((frames) => tallyFrames(frames).finalTranscripts.some((text) => SPOKEN.test(text))) ??
        liveSockets[0] ??
        [];
      const played = () => page.evaluate(() => (window as unknown as MicWindow).__ogmFakeMic.playedAudio);
      await page.evaluate(() => (window as unknown as MicWindow).__ogmFakeMic.play('talk'));
      cost.audioSentSeconds += CLIP_SECONDS.talk;
      await until(async () => {
        const audio = await played();
        return twoWayFailure(spokenSocket(), audio) === null;
      }, wait);
      const playedAudio = await played();
      const frames = spokenSocket();
      await still('voice');
      // Hang up as soon as the reply is in: the call is billed by the minute.
      await endVoiceConversation(dialog);
      cost.callSeconds = (Date.now() - callStarted) / 1000;
      callStarted = undefined;
      const failure = twoWayFailure(frames, playedAudio);
      if (failure) await failed('two-way', new StepFailed(failure));
      else
        steps.push({
          name: 'two-way',
          ok: true,
          detail: `agent reply audio ${tallyFrames(frames, SPOKEN).agentAudioFrames} frames, ${replyPlaybackSeconds(frames, playedAudio).toFixed(1)} s played`,
        });
    } catch (error) {
      await failed('two-way', error);
    }
  } finally {
    // A step that failed mid-call still spent the minutes up to the hang-up that closing the page does.
    if (callStarted !== undefined) cost.callSeconds = (Date.now() - callStarted) / 1000;
    await context.close().catch(() => undefined);
    await internal(config, `/voice-fixtures/${run}`, { method: 'DELETE' }).catch(() => undefined);
  }
  const after = (await config.usage?.()) ?? null;
  cost.characters = before === null || after === null ? null : after - before;
  writeFileSync(
    join(config.out, 'voice-e2e.json'),
    `${JSON.stringify({ steps, cost, frames: tallyFrames(liveSockets.flat()), stills }, null, 2)}\n`,
  );
  return { steps, cost, stills };
}
