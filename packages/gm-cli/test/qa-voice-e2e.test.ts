import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  costLine,
  cancelFailedDictation,
  dictateOn,
  dictationFailure,
  dictationAttemptHealth,
  dictationSocketHealth,
  endVoiceConversation,
  elevenLabsUsage,
  installFakeMic,
  LABELS,
  openNewGameChat,
  playedReplySeconds,
  startVoiceConversation,
  tallyFrames,
  twoWayFailure,
  voiceE2e,
  voiceE2eStepsPassed,
} from '../src/qa-voice-e2e.js';
import { gm, tempDir } from './helpers.js';

afterEach(() => vi.unstubAllGlobals());

const frame = (value: Record<string, unknown>) => JSON.stringify(value);
const greetingAudio = { type: 'agent_audio', turn_id: 'greeting', format: 'pcm_16000', data_b64: 'AAABAA==' };
const replyAudio = { type: 'agent_audio', turn_id: 'reply', format: 'pcm_16000', data_b64: 'AQAAAA==' };
const playedAudio = (audio: typeof replyAudio) => ({ [`${audio.format}:${audio.data_b64}`]: 1.2 });

it('records the PCM contents only when the started buffer is connected to the speakers', () => {
  const samples = new Float32Array(320);
  samples.set([1 / 32768, -2 / 32768]);
  const pcm = Buffer.alloc(640);
  pcm.writeInt16LE(1, 0);
  pcm.writeInt16LE(-2, 2);
  class Source {
    context = { state: 'running', destination: {} };
    buffer = { duration: 0.02, sampleRate: 16_000, numberOfChannels: 1, getChannelData: () => samples };
    connect(destination: object) {
      return destination;
    }
    disconnect() {}
    start() {}
  }
  const window = {};
  vi.stubGlobal('window', window);
  vi.stubGlobal('navigator', { audioSession: { type: 'auto' } });
  vi.stubGlobal('AudioBufferSourceNode', Source);
  installFakeMic({});

  const disconnected = new Source();
  disconnected.connect({});
  disconnected.start();
  const detached = new Source();
  detached.connect(detached.context.destination);
  detached.disconnect();
  detached.start();
  expect(window).toHaveProperty('__ogmFakeMic.playedAudio', {});

  const speaker = new Source();
  expect(speaker.connect(speaker.context.destination)).toBe(speaker.context.destination);
  speaker.start();

  expect(window).toHaveProperty('__ogmFakeMic.playedAudio', { [`pcm_16000:${pcm.toString('base64')}`]: 0.02 });
});

it('requires a final transcript and clean end on the dictation socket', () => {
  const final = frame({ type: 'transcript', kind: 'final', text: 'hello' });
  const ended = frame({ type: 'ended' });
  expect(dictationSocketHealth([final, ended])).toBe(true);
  expect(dictationSocketHealth([final])).toBe(false);
  expect(dictationSocketHealth([ended, final])).toBe(false);
  expect(dictationSocketHealth([ended, final, ended])).toBe(false);
  expect(dictationAttemptHealth([[final], [ended]])).toBe(false);
  expect(dictationAttemptHealth([[final, ended], [final]])).toBe(false);
  expect(dictationAttemptHealth([[final, ended]])).toBe(true);
  expect(dictationSocketHealth([final, ended, frame({ type: 'error' })])).toBe(false);
  expect(dictationSocketHealth([frame({ type: 'transcript', kind: 'final', text: ' ' }), ended])).toBe(false);
});

// The prod check clicks the app's composer by its button names. When the build chat moved to the aiur composer the old
// names ('Hold to talk', 'Start voice chat') matched nothing, and the post-deploy voice check failed on every deploy
// without ever reaching the voice host (2026-11-21).
it('looks for the button names the shared composer renders', () => {
  const composer = [
    'src/features/build-chat/AiurComposer.tsx',
    'src/features/build-chat/composer-voice-controls.ts',
    'vendor/aiur-conversation/src/composer.mjs',
    'vendor/aiur-conversation/src/composer-view.mjs',
  ]
    .map((file) => readFileSync(new URL(`../../../apps/web/${file}`, import.meta.url), 'utf8'))
    .join('\n');
  for (const label of Object.values(LABELS)) expect(composer).toContain(label);
});

it('starts a live call from dictation and waits for Talk live to be pressed or Live voice to open', async () => {
  const steps: string[] = [];
  const page = { getByRole: (_role: string, { name }: { name: string }) => ({ name }) };
  const dialog = {
    page: () => page,
    getByRole: (_role: string, { name, pressed }: { name: string; pressed?: boolean }) => ({
      tap: async () => {
        steps.push(`tap ${name}${pressed === undefined ? '' : ` pressed=${pressed}`}`);
      },
      or: (other: { name: string }) => ({
        first: () => ({
          waitFor: async () => {
            steps.push(`wait ${name} pressed=${pressed} or ${other.name}`);
          },
        }),
      }),
    }),
  };
  await startVoiceConversation(dialog as unknown as Parameters<typeof startVoiceConversation>[0]);
  expect(steps).toEqual(['tap Voice', 'tap Talk live pressed=false', 'wait Talk live pressed=true or Live voice']);
});

it('routes New Game draft creation to the seeded QA fixture and blocks a second create', async () => {
  let handler: ((route: unknown) => Promise<unknown>) | undefined;
  const fulfill = vi.fn(async () => {});
  const abort = vi.fn(async () => {});
  const request = { request: () => ({ method: () => 'POST' }), fulfill, abort };
  const context = {
    route: vi.fn(async (_pattern: string, callback: (route: unknown) => Promise<unknown>) => {
      handler = callback;
    }),
  };
  const page = {
    goto: vi.fn(async () => {
      await handler!(request);
    }),
    locator: () => ({ waitFor: vi.fn(async () => {}) }),
  };
  await openNewGameChat(
    page as unknown as Parameters<typeof openNewGameChat>[0],
    context as unknown as Parameters<typeof openNewGameChat>[1],
    'https://app.example.test',
    'd_qa-voice',
  );
  expect(context.route).toHaveBeenCalledWith('**/api/v1/game-drafts', expect.any(Function));
  expect(page.goto).toHaveBeenCalledWith('https://app.example.test/new?step=talk', {
    waitUntil: 'load',
    timeout: 60_000,
  });
  expect(fulfill).toHaveBeenCalledWith({
    status: 201,
    contentType: 'application/json',
    body: JSON.stringify({ draftId: 'd_qa-voice', jobId: 'draft:d_qa-voice', status: 'open' }),
  });
  expect(fulfill).toHaveBeenCalledTimes(1);
  await handler!(request);
  expect(abort).toHaveBeenCalledWith('blockedbyclient');
});

it('cancels an active dictation after a failed attempt', async () => {
  const actions: string[] = [];
  const dialog = {
    getByRole: (_role: string, { name }: { name: string }) => ({
      isVisible: async () => true,
      dispatchEvent: async () => {
        actions.push(name);
      },
    }),
  };
  await cancelFailedDictation(dialog as unknown as Parameters<typeof cancelFailedDictation>[0]);
  expect(actions).toEqual(['Close voice']);
});

const qaDraft = 'Please reply with QA-test-dictation.';

it.each([
  { draft: undefined, body: 'Make the sky blue.', expected: { text: 'Make the sky blue.' } },
  { draft: qaDraft, body: `${qaDraft} Make the sky blue.`, expected: { text: `${qaDraft} Make the sky blue.` } },
  { draft: qaDraft, body: 'Make the sky blue.', expected: { error: 'the dictated message lost its reply marker' } },
  {
    draft: qaDraft,
    body: `${qaDraft} Make the sky.`,
    expected: { error: 'the dictated message was "Make the sky.", not the clip\'s words' },
  },
])('sends the finalized dictation directly to the chat ($body)', async ({ draft, body, expected }) => {
  const tap = vi.fn(async () => {});
  const waitForResponse = vi.fn(async (match: (response: unknown) => boolean) => {
    const response = {
      url: () => 'https://app.example.test/api/v1/me/executor/thread/messages',
      request: () => ({ method: () => 'POST', postDataJSON: () => ({ text: body }) }),
      ok: () => true,
    };
    expect(match(response)).toBe(true);
    return response;
  });
  const page = { evaluate: vi.fn(async () => 0), waitForFunction: vi.fn(), waitForTimeout: vi.fn(), waitForResponse };
  const dialog = {
    getByRole: (_role: string, { name }: { name: string }) => ({ tap: () => tap(name) }),
  };
  const result = await dictateOn(
    page as unknown as Parameters<typeof dictateOn>[0],
    dialog as unknown as Parameters<typeof dictateOn>[1],
    ['/api/v1/me/executor/thread/messages'],
    1_000,
    vi.fn(),
    draft,
  ).then(
    (text) => ({ text }),
    (error: Error) => ({ error: error.message }),
  );
  expect(result).toEqual(expected);
  expect(tap.mock.calls).toEqual([['Voice'], ['Send']]);
});

it('fails the two-way check when the end voice control is unavailable', async () => {
  const dialog = {
    getByRole: () => ({
      tap: async () => {
        throw new Error('missing end control');
      },
    }),
  };
  await expect(endVoiceConversation(dialog as unknown as Parameters<typeof endVoiceConversation>[0])).rejects.toThrow(
    'missing end control',
  );
});

it.each(['reply', 'greeting', 'reconnect'] as const)('checks ticket dictation and %s audio', async (playback) => {
  type FakeResponse = {
    url(): string;
    request(): { method(): string; postDataJSON(): { text: string } };
    ok(): boolean;
  };
  const origin = 'https://app.example.test';
  const text = 'Make the sky blue.';
  const response = (path: string): FakeResponse => ({
    url: () => `${origin}${path}`,
    request: () => ({ method: () => 'POST', postDataJSON: () => ({ text }) }),
    ok: () => true,
  });
  const waitForResponse = vi.fn(async (matches: (item: FakeResponse) => boolean) => {
    const item = response('/api/v1/games/qa-game/tickets/879/conversation');
    if (!matches(item) || matches(response('/api/v1/games/qa-game/tickets/880/conversation')))
      throw new Error('The check did not wait for the QA voice ticket POST');
    return item;
  });
  let connectVoice: (socket: unknown) => void;
  let emitLive: (item: { payload: string }) => void;
  const locator = {
    and: () => locator,
    click: async () => {},
    dispatchEvent: async () => {},
    getAttribute: async () => 'true',
    getByRole: (_role: string, options: { pressed?: boolean }) =>
      options.pressed === true
        ? {
            or: () => ({ first: () => ({ waitFor: startCall }) }),
          }
        : locator,
    filter: () => locator,
    first: () => locator,
    innerText: async () => 'Hello, can you hear me?',
    isVisible: async () => true,
    last: () => locator,
    locator: () => locator,
    page: () => page,
    tap: async () => {},
    waitFor: async () => {},
  };
  const startCall = async () => {
    connectVoice({
      url: () => `${origin}/ws/voice`,
      on: (_event: string, emit: typeof emitLive) => {
        emitLive = emit;
        emitLive({ payload: frame({ type: 'state', state: 'listening' }) });
        emitLive({ payload: frame(greetingAudio) });
      },
    });
  };
  const page = {
    evaluate: vi.fn(),
    getByRole: locator.getByRole,
    goto: vi.fn(async (url: string) => {
      if (url.endsWith('/new?step=talk')) throw new Error('Skip New Game in this test');
    }),
    locator: () => locator,
    on: (event: string, connect: (socket: unknown) => void) => {
      if (event !== 'websocket') return;
      connectVoice = connect;
      page.evaluate
        .mockImplementationOnce(async () => 0)
        .mockImplementationOnce(async () => {
          connect({
            url: () => `${origin}/ws/voice?mode=dictate`,
            on: (_signal: string, emit: (item: { payload: string }) => void) => {
              emit({ payload: frame({ type: 'transcript', kind: 'final', text }) });
              emit({ payload: frame({ type: 'ended' }) });
            },
          });
        })
        .mockImplementationOnce(async () => {
          emitLive({ payload: frame({ type: 'transcript', kind: 'final', text: 'Hello, can you hear me?' }) });
          if (playback === 'reconnect') {
            connect({
              url: () => `${origin}/ws/voice`,
              on: (_signal: string, emit: typeof emitLive) => emit({ payload: frame(replyAudio) }),
            });
          } else {
            emitLive({ payload: frame({ type: 'agent_text', turn_id: 'reply', final: true, text: 'Yes.' }) });
            emitLive({ payload: frame(replyAudio) });
          }
        })
        // The greeting may start playing during the input clip, even if the reply itself never plays.
        .mockResolvedValue(playedAudio(playback === 'greeting' ? greetingAudio : replyAudio));
    },
    screenshot: async () => {},
    url: () => `${origin}/all`,
    waitForFunction: vi.fn(),
    waitForResponse,
    waitForTimeout: vi.fn(),
  };
  const context = {
    addCookies: vi.fn(),
    addInitScript: vi.fn(),
    close: async () => {},
    grantPermissions: vi.fn(),
    newPage: async () => page,
    route: vi.fn(),
  };
  const browser = { newContext: async () => context } as unknown as Parameters<typeof voiceE2e>[0];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      if (init?.method === 'POST') return Response.json({ draftId: 'd_qa-voice', gameId: 'qa-game', jobId: 'j_qa' });
      if (init?.method === 'DELETE') return Response.json({});
      throw new Error('Ticket voice does not store a build transcript');
    }),
  );

  const result = await voiceE2e(browser, {
    origin,
    api: 'https://api.example.test',
    internalToken: 'test',
    cookie: { name: 'session', value: 'test' },
    out: tempDir(),
    stamp: 'run-1',
    timeoutMs: 1,
  });
  expect(waitForResponse).toHaveBeenCalledOnce();
  expect(result.steps[1]).toEqual({ name: 'dictation', ok: true, detail: text });
  expect(result.steps[2]).toMatchObject({ name: 'two-way', ok: playback === 'reply' });
  // A reply on a reconnected socket has no creator turn before it, so neither case proves the reply played.
  if (playback !== 'reply')
    expect(result.steps[2]?.failure).toBe('no finalized reply with matching audio playback after the prompt');
});

it.each([false, true])('records each voice failure even when screenshot capture fails: %s', async (captureFails) => {
  const out = tempDir();
  const locator = {
    and: () => locator,
    getByRole: () => locator,
    isVisible: async () => true,
    dispatchEvent: async () => {},
  };
  const page = {
    mouse: { up: async () => {} },
    on: () => {},
    getByRole: () => locator,
    locator: () => locator,
    goto: vi.fn(async () => {
      throw new Error('locator.click: timeout\nwaiting for QA voice');
    }),
    url: () => 'https://app.example.test/all',
    screenshot: async ({ path }: { path: string }) => {
      if (captureFails) throw new Error('capture unavailable');
      writeFileSync(path, 'still');
    },
  };
  const context = {
    grantPermissions: vi.fn(async () => {}),
    route: vi.fn(async () => {}),
    addCookies: async () => {},
    addInitScript: async () => {},
    newPage: async () => page,
    close: async () => {},
  };
  const browser = { newContext: async () => context } as unknown as Parameters<typeof voiceE2e>[0];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) =>
      String(input).includes('/voice-fixtures') && init?.method === 'POST'
        ? Response.json({ draftId: 'd_qa-voice', gameId: 'qa-game', jobId: 'j_qa-voice' })
        : Response.json({}),
    ),
  );
  const result = await voiceE2e(browser, {
    origin: 'https://app.example.test',
    api: 'https://api.example.test',
    internalToken: 'test',
    cookie: { name: 'session', value: 'test' },
    out,
    stamp: 'run-1',
  });
  expect(page.goto).toHaveBeenCalledTimes(3);
  expect(context.grantPermissions).toHaveBeenCalledWith(['local-network-access'], {
    origin: 'https://app.example.test',
  });
  expect(result.stills).toHaveLength(captureFails ? 0 : 3);
  for (const step of result.steps) {
    expect(step).toMatchObject({ ok: false, url: 'https://app.example.test/all' });
    expect(step.failure).toContain('waiting for QA voice');
    if (captureFails) expect(step.failure).toContain('Screenshot failed: Error: capture unavailable');
  }
  expect(JSON.parse(readFileSync(join(out, 'voice-e2e.json'), 'utf8')).stills).toEqual(result.stills);
});

describe('voice socket tally (#879)', () => {
  // The two-way check passes only on audio the agent actually streamed back, so the tally must count agent_audio
  // frames and nothing else as reply audio; a state or caption frame alone is not a reply Kevin would hear.
  it('counts the agent audio, final captions and states that crossed the socket', () => {
    const tally = tallyFrames([
      frame({ type: 'state', state: 'connecting' }),
      frame({ type: 'state', state: 'listening' }),
      frame({ type: 'transcript', kind: 'partial', text: 'Hel' }),
      frame({ type: 'transcript', kind: 'final', text: 'Hello, can you hear me?' }),
      frame({ type: 'agent_text', turn_id: 't1', text: 'Yes', final: false }),
      frame({ type: 'agent_text', turn_id: 't1', text: 'Yes, I can.', final: true }),
      frame({ type: 'agent_audio', turn_id: 't1', format: 'pcm_16000', data_b64: 'AAAA' }),
      frame({ type: 'agent_audio', turn_id: 't1', format: 'pcm_16000', data_b64: 'AAAAAAAA' }),
      frame({ type: 'agent_audio', turn_id: 't1', format: 'pcm_16000', data_b64: '' }),
      'not json',
    ]);
    expect(tally).toEqual({
      states: ['connecting', 'listening'],
      finalTranscripts: ['Hello, can you hear me?'],
      agentText: ['Yes, I can.'],
      agentAudioFrames: 2,
      agentAudioBytes: 9,
      replyAudioFrames: 2,
      errors: [],
    });
  });

  it('keeps the error codes the host sent', () => {
    expect(tallyFrames([frame({ type: 'error', code: 'provider_unavailable' })]).errors).toEqual([
      'provider_unavailable',
    ]);
  });
});

describe('verdicts', () => {
  // One-way passes only when the clip's words reach the chat.
  it('passes dictation only on the clip’s words', () => {
    expect(dictationFailure('Make the sky blue.')).toBeNull();
    expect(dictationFailure('make the skies Blue')).toBeNull();
    expect(dictationFailure('Make the sky')).toMatch(/not the clip's words/);
    expect(dictationFailure('the sky blue')).toMatch(/not the clip's words/);
    expect(dictationFailure('Make sky blue')).toMatch(/not the clip's words/);
    expect(dictationFailure('blue make the sky')).toMatch(/not the clip's words/);
    expect(dictationFailure('blue')).toMatch(/not the clip's words/);
    expect(dictationFailure('  ')).toBe('the dictated message was empty');
    expect(dictationFailure('Hello there')).toMatch(/not the clip's words/);
  });

  const creatorTurn = frame({ type: 'transcript', kind: 'final', text: 'Hello, can you hear me?' });
  const reply = frame(replyAudio);
  const audio = frame({ type: 'agent_audio', turn_id: 't', format: 'pcm_16000', data_b64: 'AAAA' });
  const heard = tallyFrames([creatorTurn, reply]);

  it('requires the final live phrase and reply audio after it rather than the greeting', () => {
    expect(twoWayFailure(heard, 1.2)).toBeNull();
    expect(twoWayFailure(tallyFrames([reply, creatorTurn]), 1.2)).toBe(
      'no agent audio streamed back after the creator spoke',
    );
    expect(twoWayFailure(tallyFrames([reply]), 1.2)).toBe(
      "the voice socket did not transcribe the creator's spoken turn",
    );
    const dictated = frame({ type: 'transcript', kind: 'final', text: 'Make the sky blue.' });
    expect(twoWayFailure(tallyFrames([dictated, reply]), 1.2)).toBe(
      "the voice socket did not transcribe the creator's spoken turn",
    );
    const partial = frame({ type: 'transcript', kind: 'partial', text: 'Hello, can you hear me?' });
    expect(twoWayFailure(tallyFrames([partial, reply]), 1.2)).toBe(
      "the voice socket did not transcribe the creator's spoken turn",
    );
  });

  it('rejects greeting audio even when the actual reply has a caption', () => {
    const reply = frame({ type: 'agent_text', turn_id: 'reply', text: 'Yes, I can.', final: true });
    const tally = tallyFrames([audio, creatorTurn, reply]);
    expect(tally.agentAudioFrames).toBe(1);
    expect(twoWayFailure(tally, 1.2)).toBe('no agent audio streamed back after the creator spoke');
  });

  it('requires actual reply playback and a final caption before hanging up', () => {
    const greeting = frame({ type: 'agent_text', turn_id: 'greeting', text: 'Hi', final: false });
    const greetingAudio = frame({
      type: 'agent_audio',
      turn_id: 'greeting',
      format: 'pcm_16000',
      data_b64: 'AQABAA==',
    });
    const greetingFinal = frame({ type: 'agent_text', turn_id: 'greeting', text: 'Hi there.', final: true });
    const partialReply = frame({ type: 'agent_text', turn_id: 'reply-text', text: 'Yes', final: false });
    const finalReply = frame({ type: 'agent_text', turn_id: 'reply-text', text: 'Yes, I can.', final: true });
    const frames = [greeting, greetingAudio, creatorTurn, greetingFinal, audio, partialReply];
    const greetingPlayback = { 'pcm_16000:AQABAA==': 1 };
    const bothPlayed = { ...greetingPlayback, 'pcm_16000:AAAA': 0.8 };

    expect(playedReplySeconds(frames, bothPlayed)).toBe(0);
    expect(playedReplySeconds([...frames, finalReply], greetingPlayback)).toBe(0);
    expect(playedReplySeconds([...frames, finalReply], bothPlayed)).toBe(0.8);
  });

  // Frames the app cannot decode never reach the speaker; Kevin would hear nothing, so the check must fail.
  it('fails two-way when audio frames arrived but the app played none of them', () => {
    expect(twoWayFailure(heard, 0)).toBe('agent audio arrived but the app played none after the prompt');
  });

  it('ignores fresh audio chunks from a greeting that continues after the final transcript', () => {
    const greetingStart = frame(greetingAudio);
    const greetingText = frame({ type: 'agent_text', turn_id: greetingAudio.turn_id, final: true, text: 'Hello!' });
    const greetingTail = { ...greetingAudio, data_b64: 'AQABAA==' };
    for (const greeting of [greetingStart, greetingText]) {
      const replyText = frame({ type: 'agent_text', turn_id: replyAudio.turn_id, final: true, text: 'Yes.' });
      const frames = [greeting, creatorTurn, frame(greetingTail), replyText, reply];
      expect(playedReplySeconds(frames, playedAudio(greetingTail))).toBe(0);
      expect(playedReplySeconds(frames, playedAudio(replyAudio))).toBe(1.2);
    }
  });

  it('fails two-way when the host reported an error, even with audio', () => {
    const tally = tallyFrames([creatorTurn, reply, frame({ type: 'error', code: 'transcript_store_failed' })]);
    expect(twoWayFailure(tally, 1)).toBe('the voice socket sent errors: transcript_store_failed');
  });
});

describe('voice E2E pass gate', () => {
  const steps = [
    { name: 'new-game-dictation', ok: true },
    { name: 'dictation', ok: true },
    { name: 'two-way', ok: true },
  ] as const;

  it('requires all three deployed voice steps to pass', () => {
    expect(voiceE2eStepsPassed(steps)).toBe(true);
    expect(voiceE2eStepsPassed(steps.slice(1))).toBe(false);
    const failed = steps.map((step) => ({ ...step, ok: step.name !== 'dictation' }));
    expect(voiceE2eStepsPassed(failed)).toBe(false);
  });
});

describe('cost report', () => {
  it('reads the account’s used characters with the key in the header, never the URL', async () => {
    const fetcher = vi.fn(async () => Response.json({ character_count: 1234, character_limit: 100000 }));
    expect(await elevenLabsUsage('sk-test', fetcher as unknown as typeof fetch)()).toBe(1234);
    const [url, init] = fetcher.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://api.elevenlabs.io/v1/user/subscription');
    expect(url).not.toContain('sk-test');
    expect(init.headers).toEqual({ 'xi-api-key': 'sk-test' });
  });

  it('reports unknown rather than a wrong number when the usage cannot be read', async () => {
    const refused = vi.fn(async () => new Response('', { status: 401 }));
    expect(await elevenLabsUsage('sk-test', refused as unknown as typeof fetch)()).toBeNull();
    const down = vi.fn(async () => {
      throw new Error('offline');
    });
    expect(await elevenLabsUsage('sk-test', down as unknown as typeof fetch)()).toBeNull();
    expect(costLine({ characters: null, audioSentSeconds: 3.23, callSeconds: 9 })).toBe(
      'cost elevenlabs characters=unknown minutes=0.15 audio_sent_s=3.2 call_s=9.0',
    );
    expect(costLine({ characters: 41, audioSentSeconds: 3.2, callSeconds: 12 })).toContain('characters=41');
  });
});

function host(qa: string) {
  const home = tempDir();
  const env = join(home, '.config', 'ogm', 'env');
  mkdirSync(env, { recursive: true });
  writeFileSync(
    join(env, 'api.env'),
    'OGM_APP_ORIGIN=https://app.example.test\nOGM_API_PORT=4300\nOGM_INTERNAL_TOKEN=t\n',
  );
  if (qa) writeFileSync(join(env, 'qa.env'), qa);
  return home;
}

describe('gm qa voice-e2e', () => {
  // The deploy hook reads the last line, so a host that cannot run the check still ends with a failing exit line.
  it('fails with its exit line when the host has no QA session', async () => {
    const { code, out, err } = await gm(['qa', 'voice-e2e'], { home: host('') });
    expect(code).toBe(1);
    expect(out.at(-1)).toBe('exit=1 qa-voice-e2e');
    expect(err.join('\n')).toContain('ops/bin/ogm-qa-session');
  });

  it('fails with its exit line when the QA session has expired', async () => {
    const qa =
      'OGM_QA_SESSION_COOKIE_NAME=s\nOGM_QA_SESSION_COOKIE=v\nOGM_QA_SESSION_EXPIRES=2020-01-01T00:00:00.000Z\n';
    const { code, out, err } = await gm(['qa', 'voice-e2e'], { home: host(qa) });
    expect(code).toBe(1);
    expect(out.at(-1)).toBe('exit=1 qa-voice-e2e');
    expect(err.join('\n')).toContain('expired');
  });

  // Each run replaces the QA game's voice build; a second run alongside the first would delete its build mid-call.
  it('does not start while another run holds the QA game', async () => {
    const env = join(host('OGM_QA_SESSION_COOKIE_NAME=s\nOGM_QA_SESSION_COOKIE=v\n'), '.config', 'ogm', 'env');
    const { acquireSlot } = await import('@ogm/gm-verify');
    const held = await acquireSlot({ runtimeDir: join(env, 'qa-voice-e2e-lock'), slots: 1 });
    const launched = vi.fn();
    vi.stubGlobal('fetch', launched);
    try {
      const { code, out, err } = await gm(['qa', 'voice-e2e'], {
        home: tempDir(),
        env: { OGM_ENV_DIR: env, OGM_QA_LOCK_WAIT_MS: '50' },
      });
      expect(code).toBe(1);
      expect(out.at(-1)).toBe('exit=1 qa-voice-e2e');
      expect(err.join('\n')).toContain('another voice E2E still held the QA game');
      expect(launched).not.toHaveBeenCalled();
    } finally {
      held.release();
    }
  });
});
