import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { openRunningTicket, openTicketBuilds } from './qa-review-checks.js';
import { disableBackdropFilter } from './qa-play-frame-rate.js';
import { finishVoiceLiveCall } from './qa-voice-live.js';

type Browser = Awaited<ReturnType<(typeof import('@ogm/gm-verify'))['launch']>>;
type Context = Awaited<ReturnType<Browser['newContext']>>;
type Page = Awaited<ReturnType<Awaited<ReturnType<Browser['newContext']>>['newPage']>>;
type Locator = ReturnType<Page['locator']>;

// The prod voice check (#879): as the QA creator, open a seeded build's chat on a phone, hold the mic while a recorded
// clip plays into a fake microphone and see the words land in the message box, then hold a short voice session and
// see the agent's audio stream back and the turn stored in the chat. Everything after the seed is the deployed path:
// the app, the API's tokens, the voice host and ElevenLabs.

/** Spoken by Piper's public-domain LJSpeech voice, 16 kHz mono; together 3.2 s, under the ticket's 10 s cap. */
export const CLIPS = { dictate: 'say.wav', talk: 'hello.wav' } as const;
export const CLIP_SECONDS = { dictate: 1.61, talk: 1.62 } as const;
/** Every spoken word must reach the box in order; distinctive-word-only checks miss clipped openings. */
export const DICTATED = /\bmake\b.*\bthe\b.*\bsk(?:y|ies)\b.*\bblue\b/iu;
const MEDIA_DIR = new URL('../qa/voice-e2e/', import.meta.url);
const VIEWPORT = { width: 390, height: 844 };
const IPHONE_UA =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/27.2 Mobile/15E148 Safari/604.1';
const TITLE = 'QA voice';
/** The vendored aiur composer's button names (apps/web/vendor/aiur-conversation); a renamed button blinds this check. */
export const LABELS = {
  dictate: 'Dictate',
  startVoice: 'Switch to voice conversation',
} as const;

/** Voice is offered from the active dictation row in the shared composer. */
export async function startVoiceFromDictation(dialog: ReturnType<Page['getByRole']>): Promise<void> {
  await dialog.getByRole('button', { name: LABELS.dictate }).click({ timeout: 20_000 });
  // The dictation row animates in, and under host load WebKit never sees the offer stable; the step still fails
  // unless the call reaches listening.
  const start = dialog.getByRole('button', { name: LABELS.startVoice });
  await start.waitFor({ state: 'visible', timeout: 20_000 });
  await start.click({ timeout: 20_000, force: true });
}

/** Release a failed one-way attempt so it cannot hide the next attempt's microphone. */
export async function cancelFailedDictation(page: Page, dialog: ReturnType<Page['getByRole']>): Promise<void> {
  const cancel = dialog.getByRole('button', { name: 'Cancel dictation' });
  if (await cancel.isVisible().catch(() => false)) await cancel.dispatchEvent('click').catch(() => undefined);
  await page.mouse.up().catch(() => undefined);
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
  replyAudioFrames: number;
  errors: string[];
};

export type VoiceStep = {
  name: 'new-game-dictation' | 'dictation' | 'two-way';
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

export function tallyFrames(frames: readonly string[]): VoiceTally {
  const tally: VoiceTally = {
    states: [],
    finalTranscripts: [],
    agentText: [],
    agentAudioFrames: 0,
    agentAudioBytes: 0,
    replyAudioFrames: 0,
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
        if (frame.kind === 'final' && text.trim()) tally.finalTranscripts.push(text);
        break;
      case 'agent_text':
        if (frame.final === true && text) tally.agentText.push(text);
        break;
      case 'agent_audio':
        if (typeof frame.data_b64 === 'string' && frame.data_b64.length > 0) {
          tally.agentAudioFrames += 1;
          tally.agentAudioBytes += Math.floor((frame.data_b64.length * 3) / 4);
          // ElevenLabs finalizes the creator's turn immediately before the reply.
          if (tally.finalTranscripts.length > 0) tally.replyAudioFrames += 1;
        }
        break;
      case 'error':
        tally.errors.push(typeof frame.code === 'string' ? frame.code : JSON.stringify(frame).slice(0, 120));
        break;
    }
  }
  return tally;
}

/** Match the finalized reply's wire audio to buffers the app actually started. */
export function playedReplySeconds(frames: readonly string[], played: Readonly<Record<string, number>>): number {
  let heardCreator = false;
  let finalizedReply = false;
  const earlierTurns = new Set<string>();
  const earlierAudio = new Set<string>();
  const replyAudio = new Set<string>();
  for (const raw of frames) {
    let frame: Record<string, unknown>;
    try {
      frame = JSON.parse(raw) as Record<string, unknown>;
    } catch {
      continue;
    }
    if (!frame) continue;
    if (frame.type === 'transcript' && frame.kind === 'final' && typeof frame.text === 'string') {
      if (!['', '…', '...'].includes(frame.text.trim())) heardCreator = true;
    }
    const turn = frame.turn_id;
    if (typeof turn !== 'string') continue;
    if (!heardCreator && turn) earlierTurns.add(turn);
    // ElevenLabs can give caption and audio events different IDs. Use their order after the creator's final transcript.
    const afterCreator = heardCreator && !earlierTurns.has(turn);
    if (
      afterCreator &&
      frame.type === 'agent_text' &&
      frame.final === true &&
      typeof frame.text === 'string' &&
      frame.text.trim()
    ) {
      finalizedReply = true;
    }
    if (frame.type === 'agent_audio' && typeof frame.format === 'string' && typeof frame.data_b64 === 'string') {
      const key = `${frame.format}:${frame.data_b64}`;
      (afterCreator ? replyAudio : earlierAudio).add(key);
    }
  }
  if (!finalizedReply) return 0;
  let seconds = 0;
  for (const key of replyAudio) {
    // A buffer shared with the greeting cannot establish which turn played.
    if (!earlierAudio.has(key)) seconds += played[key] ?? 0;
  }
  return seconds;
}

/** One-way: the complete clip's words reached the message box in order. */
export function dictationFailure(box: string): string | null {
  if (!box.trim()) return 'the message box stayed empty after the clip';
  if (!DICTATED.test(box)) return `the message box shows "${box.slice(0, 80)}", not the clip's words`;
  return null;
}

function storedVoiceFailure(stored: readonly { actor: string; text: string | null }[]): string | null {
  const creatorTurn = stored.findIndex((message) => message.actor === 'creator' && message.text?.trim());
  if (creatorTurn < 0) return "no transcript of the creator's turn was stored in the chat";
  // The voice host delivers turns in order. A greeting before the creator speaks cannot count as the reply.
  if (!stored.slice(creatorTurn + 1).some((message) => message.actor === 'agent' && message.text?.trim()))
    return "no transcript of the agent's reply was stored in the chat";
  return null;
}

/** Two-way: require reply audio, playback after the prompt, and both sides of the exchange in storage. */
export function twoWayFailure(
  tally: VoiceTally,
  playedAfterPrompt: number,
  stored: readonly { actor: string; text: string | null }[],
): string | null {
  const failures: string[] = [];
  if (tally.errors.length) failures.push(`the voice socket sent errors: ${tally.errors.join(', ')}`);
  if (tally.replyAudioFrames === 0) failures.push('no agent audio streamed back after the creator spoke');
  else if (playedAfterPrompt <= 0) failures.push('agent audio arrived but the app played none after the prompt');
  const storageFailure = storedVoiceFailure(stored);
  if (storageFailure) failures.push(storageFailure);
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
 * The app's own capture code reads it through `getUserMedia`, exactly as it reads a phone's microphone. It also counts
 * the PCM buffers the page starts on the speaker connection, so QA can match the output to the reply frames.
 * It keeps Safari's audio-session rule, which Chromium lacks: the microphone is refused while
 * `navigator.audioSession.type` is neither 'auto' nor 'play-and-record' (#1325: 'playback' broke voice on iPhones).
 */
export function installFakeMic(clips: Record<string, string>): void {
  type Mic = {
    context?: AudioContext;
    destination?: MediaStreamAudioDestinationNode;
    played: string[];
    requested: number;
    playedAudio: Record<string, number>;
  };
  const mic: Mic = { played: [], requested: 0, playedAudio: {} };
  const speakerSources = new WeakSet<AudioBufferSourceNode>();
  const sourceNode = AudioBufferSourceNode.prototype;
  const { connect, disconnect, start } = sourceNode;
  sourceNode.connect = function (
    this: AudioBufferSourceNode,
    ...args: [destination: AudioNode | AudioParam, output?: number, input?: number]
  ) {
    const result = Reflect.apply(connect, this, args);
    if (args[0] === this.context.destination) speakerSources.add(this);
    return result;
  };
  sourceNode.disconnect = function (
    this: AudioBufferSourceNode,
    ...args: [destination?: AudioNode | AudioParam | number, output?: number, input?: number]
  ) {
    Reflect.apply(disconnect, this, args);
    const [destination] = args;
    if (destination === undefined || destination === 0 || destination === this.context.destination)
      speakerSources.delete(this);
  };
  sourceNode.start = function (this: AudioBufferSourceNode, ...args: Parameters<typeof start>) {
    start.apply(this, args);
    // The client's audio unlock starts a one-sample silent buffer; only real audio (10 ms or more) counts.
    const buffer = this.buffer;
    if (!speakerSources.has(this) || !buffer || buffer.duration < 0.01) return;
    if (buffer.numberOfChannels !== 1 || this.context.state !== 'running') return;
    const channel = buffer.getChannelData(0);
    if (!channel.some((sample) => sample !== 0)) return;
    // VoiceClient maps PCM16 samples into exact Float32 fractions using the same divisor.
    const pcm = new Uint8Array(channel.length * 2);
    const samples = new DataView(pcm.buffer);
    channel.forEach((sample, index) => samples.setInt16(index * 2, Math.round(sample * 32_768), true));
    const data = btoa(pcm.reduce((binary, byte) => binary + String.fromCharCode(byte), ''));
    const key = `pcm_${buffer.sampleRate}:${data}`;
    mic.playedAudio[key] = (mic.playedAudio[key] ?? 0) + buffer.duration;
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
      get playedAudio() {
        return mic.playedAudio;
      },
      async play(name: string) {
        const { context, destination } = ensure();
        await context.resume();
        const bytes = Uint8Array.from(atob(clips[name]!), (char) => char.charCodeAt(0));
        const buffer = await context.decodeAudioData(bytes.buffer);
        const source = context.createBufferSource();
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

type FakeMic = {
  requested: number;
  playedAudio: Record<string, number>;
  played: string[];
  play(name: string): Promise<void>;
};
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

/** Wait for the composer to finish committing, and reject its reported errors. */
export async function waitForDictationCommit(
  isSettled: () => Promise<boolean>,
  error: () => Promise<string | null>,
  timeoutMs: number,
): Promise<void> {
  if (!(await until(isSettled, timeoutMs))) throw new StepFailed('dictation did not finish committing');
  const message = await error();
  if (message) throw new StepFailed(`dictation failed: ${message}`);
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

async function dictateOn(
  page: Page,
  container: Locator,
  name: 'new-game-dictation' | 'dictation',
  wait: number,
  onAudioSent: () => void,
): Promise<string> {
  const mic = container.getByRole('button', { name: LABELS.dictate });
  await mic.waitFor({ timeout: 20_000 });
  // New Game's talk step puts its composer below the fold at phone size; a press off screen never reaches the mic.
  await mic.scrollIntoViewIfNeeded();
  const composer = container.locator('aiur-composer');
  await composer.evaluate((element) => {
    element.addEventListener('aiur-composer-error', () => element.setAttribute('data-qa-dictation-error', ''));
  });
  const box = (await mic.boundingBox())!;
  const textbox = container.locator('textarea').first();
  const requestedBefore = await page.evaluate(() => (window as unknown as MicWindow).__ogmFakeMic.requested);
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.waitForFunction(
    (before) => (window as unknown as MicWindow).__ogmFakeMic.requested > before,
    requestedBefore,
    { timeout: wait },
  );
  await page.waitForTimeout(300);
  await page.evaluate(() => (window as unknown as MicWindow).__ogmFakeMic.play('dictate'));
  onAudioSent();
  await page.waitForTimeout(CLIP_SECONDS.dictate * 1000 + 800);
  await page.mouse.up();
  await waitForDictationCommit(
    async () => textbox.evaluate((input) => !(input as HTMLTextAreaElement).readOnly),
    async () =>
      (await composer.getAttribute('data-qa-dictation-error')) !== null
        ? 'the composer reported an error'
        : (await container.getByRole('alert').isVisible())
          ? await container.getByRole('alert').innerText()
          : null,
    wait,
  );
  await until(async () => dictationFailure(await textbox.inputValue()) === null, wait);
  const text = await textbox.inputValue();
  const failure = dictationFailure(text);
  if (failure) throw new StepFailed(`${name}: ${failure}`);
  return text;
}

export async function voiceE2e(browser: Browser, config: VoiceE2eConfig): Promise<VoiceE2eResult> {
  mkdirSync(config.out, { recursive: true });
  const wait = config.timeoutMs ?? 30_000;
  const run = config.stamp;
  const stills: string[] = [];
  const steps: VoiceStep[] = [];
  const frames: string[] = [];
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
    if (typeof fixture.draftId !== 'string') throw new StepFailed('voice fixture did not return a New Game draft');
    await context.addCookies([{ ...config.cookie, url: config.origin }]);
    await context.addInitScript(installFakeMic, clips);
    // Software WebKit drawing the glass on a loaded host starves the page, so taps never settle (#2131).
    if (webkit) await context.addInitScript(disableBackdropFilter);
    const page = await context.newPage();
    page.on('websocket', (socket) => {
      if (!socket.url().includes('/ws/voice')) return;
      const dictationFrames: string[] | undefined =
        new URL(socket.url()).searchParams.get('mode') === 'dictate' ? [] : undefined;
      if (dictationFrames) dictationSockets.push(dictationFrames);
      socket.on('framereceived', ({ payload }) => {
        if (typeof payload === 'string') {
          frames.push(payload);
          dictationFrames?.push(payload);
        }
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
      const text = await dictateOn(page, page.locator('.talk-host'), 'new-game-dictation', wait, () => {
        cost.audioSentSeconds += CLIP_SECONDS.dictate;
      });
      if (!dictationAttemptHealth(dictationSockets.slice(firstSocket)))
        throw new StepFailed('dictation socket did not settle cleanly');
      await still('new-game-dictation');
      await page.locator('.talk-host textarea').first().fill('');
      steps.push({ name: 'new-game-dictation', ok: true, detail: text });
    } catch (error) {
      await cancelFailedDictation(page, page.locator('.talk-host'));
      await failed('new-game-dictation', error);
    }

    try {
      await openChat(page, config.origin);
      frames.length = 0;
      const firstSocket = dictationSockets.length;
      const text = await dictateOn(page, dialog, 'dictation', wait, () => {
        cost.audioSentSeconds += CLIP_SECONDS.dictate;
      });
      if (!dictationAttemptHealth(dictationSockets.slice(firstSocket)))
        throw new StepFailed('dictation socket did not settle cleanly');
      await still('dictation');
      await dialog.locator('textarea').first().fill('');
      steps.push({ name: 'dictation', ok: true, detail: text });
    } catch (error) {
      await cancelFailedDictation(page, dialog);
      reopenForVoice = true;
      await failed('dictation', error);
    }

    try {
      if (reopenForVoice || !(await dialog.isVisible())) await openChat(page, config.origin);
      frames.length = 0;
      callStarted = Date.now();
      await startVoiceFromDictation(dialog);
      const live = page.getByRole('dialog', { name: 'Live voice', exact: true });
      await live.waitFor({ timeout: wait });
      const listening = await until(() => tallyFrames(frames).states.includes('listening'), wait);
      if (!listening)
        throw new StepFailed(
          `the session never reached listening (states: ${tallyFrames(frames).states.join(', ') || 'none'})`,
        );
      await page.evaluate(() => (window as unknown as MicWindow).__ogmFakeMic.play('talk'));
      cost.audioSentSeconds += CLIP_SECONDS.talk;
      let replyPlayed = 0;
      const heardReply = await until(async () => {
        const played = await page.evaluate(() => (window as unknown as MicWindow).__ogmFakeMic.playedAudio);
        replyPlayed = playedReplySeconds(frames, played);
        return replyPlayed > 0;
      }, wait);
      if (!heardReply) throw new StepFailed('no finalized reply with matching audio playback after the prompt');
      await finishVoiceLiveCall(live, dialog, wait, () => still('voice'));
      cost.callSeconds = (Date.now() - callStarted) / 1000;
      callStarted = undefined;
      let stored: { actor: string; text: string | null }[] = [];
      await until(async () => {
        const report = await internal(config, `/voice-fixtures/${run}`);
        stored = (report.messages as typeof stored) ?? [];
        return storedVoiceFailure(stored) === null;
      }, 15_000);
      const tally = tallyFrames(frames);
      const failure = twoWayFailure(tally, replyPlayed, stored);
      if (failure) await failed('two-way', new StepFailed(failure));
      else
        steps.push({
          name: 'two-way',
          ok: true,
          detail: `reply audio ${tally.replyAudioFrames} frames, ${replyPlayed.toFixed(1)} s played; stored ${stored.length} turns`,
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
    `${JSON.stringify({ steps, cost, frames: tallyFrames(frames), stills }, null, 2)}\n`,
  );
  return { steps, cost, stills };
}
