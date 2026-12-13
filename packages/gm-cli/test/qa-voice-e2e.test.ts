import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  costLine,
  cancelFailedDictation,
  dictationFailure,
  dictationAttemptHealth,
  dictationSocketHealth,
  elevenLabsUsage,
  installFakeMic,
  LABELS,
  openNewGameChat,
  playedReplySeconds,
  startVoiceFromDictation,
  tallyFrames,
  twoWayFailure,
  voiceE2e,
  voiceE2eStepsPassed,
  waitForDictationCommit,
} from '../src/qa-voice-e2e.js';
import { gm, tempDir } from './helpers.js';

afterEach(() => vi.unstubAllGlobals());

const frame = (value: Record<string, unknown>) => JSON.stringify(value);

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

it('waits for the final commit and rejects an error even when partial text looks complete', async () => {
  let checks = 0;
  await expect(
    waitForDictationCommit(
      async () => ++checks > 1,
      async () => 'final transcript missing',
      1_000,
    ),
  ).rejects.toThrow('dictation failed: final transcript missing');
  expect(checks).toBe(2);
  await expect(
    waitForDictationCommit(
      async () => false,
      async () => null,
      0,
    ),
  ).rejects.toThrow('dictation did not finish committing');
});

// The prod check clicks the app's composer by its button names. When the build chat moved to the aiur composer the old
// names ('Hold to talk', 'Start voice chat') matched nothing, and the post-deploy voice check failed on every deploy
// without ever reaching the voice host (2026-11-21).
it('looks for the button names the vendored composer renders', () => {
  const composer = ['composer.mjs', 'composer-view.mjs']
    .map((file) =>
      readFileSync(new URL(`../../../apps/web/vendor/aiur-conversation/src/${file}`, import.meta.url), 'utf8'),
    )
    .join('\n');
  for (const label of Object.values(LABELS)) expect(composer).toMatch(new RegExp(`['"]${label}['"]`));
});

// The switch to voice must not wait for the offer to be stable: the dictation row animates, and on the 2026-12-10
// post-deploy run WebKit never saw it stable under host load, failing two-way voice before it started (core #2284).
it('opens dictation, then forces the switch to two-way voice once it is visible', async () => {
  const steps: string[] = [];
  const dialog = {
    getByRole: (_role: string, { name }: { name: string }) => ({
      waitFor: async ({ state }: { state: string }) => {
        steps.push(`${state} ${name}`);
      },
      click: async (options: { force?: boolean } = {}) => {
        steps.push(`${options.force ? 'force ' : ''}click ${name}`);
      },
    }),
  };
  await startVoiceFromDictation(dialog as unknown as Parameters<typeof startVoiceFromDictation>[0]);
  expect(steps).toEqual([
    'click Dictate',
    'visible Switch to voice conversation',
    'force click Switch to voice conversation',
  ]);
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

it('cancels a failed dictation before releasing the mouse', async () => {
  const actions: string[] = [];
  const page = {
    mouse: {
      up: async () => {
        actions.push('release');
      },
    },
  };
  const dialog = {
    getByRole: () => ({
      isVisible: async () => true,
      dispatchEvent: async () => {
        actions.push('cancel');
      },
    }),
  };
  await cancelFailedDictation(
    page as unknown as Parameters<typeof cancelFailedDictation>[0],
    dialog as unknown as Parameters<typeof cancelFailedDictation>[1],
  );
  expect(actions).toEqual(['cancel', 'release']);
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
        ? Response.json({ draftId: 'd_qa-voice' })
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
  // One-way passes only when the clip's own words land: an empty box, or text from somewhere else, is a failure.
  it('passes dictation only on the clip’s words', () => {
    expect(dictationFailure('Make the sky blue.')).toBeNull();
    expect(dictationFailure('make the skies Blue')).toBeNull();
    expect(dictationFailure('Make the sky')).toMatch(/not the clip's words/);
    expect(dictationFailure('the sky blue')).toMatch(/not the clip's words/);
    expect(dictationFailure('Make sky blue')).toMatch(/not the clip's words/);
    expect(dictationFailure('blue make the sky')).toMatch(/not the clip's words/);
    expect(dictationFailure('blue')).toMatch(/not the clip's words/);
    expect(dictationFailure('  ')).toBe('the message box stayed empty after the clip');
    expect(dictationFailure('Hello there')).toMatch(/not the clip's words/);
  });

  const creatorTurn = frame({ type: 'transcript', kind: 'final', text: 'Hello, can you hear me?' });
  const audio = frame({ type: 'agent_audio', turn_id: 't', format: 'pcm_16000', data_b64: 'AAAA' });
  const heard = tallyFrames([creatorTurn, audio]);

  it('passes two-way only when audio played and both sides of the exchange are stored in the chat', () => {
    const creator = { actor: 'creator', text: 'Hello, can you hear me?' };
    const greeting = { actor: 'agent', text: 'Hi there' };
    const reply = { actor: 'agent', text: 'Yes, I can hear you.' };
    expect(twoWayFailure(heard, 1.2, [greeting, creator, reply])).toBeNull();
    expect(twoWayFailure(heard, 1.2, [greeting, creator])).toBe(
      "no transcript of the agent's reply was stored in the chat",
    );
    expect(twoWayFailure(tallyFrames([]), 0, [creator, reply])).toBe(
      'no agent audio streamed back after the creator spoke',
    );
    expect(twoWayFailure(heard, 1.2, [])).toBe("no transcript of the creator's turn was stored in the chat");
    expect(twoWayFailure(heard, 1.2, [{ actor: 'creator', text: ' ' }])).toBe(
      "no transcript of the creator's turn was stored in the chat",
    );
    // An agent greeting is stored even when the clip was never heard, so it alone must not pass.
    expect(twoWayFailure(heard, 1.2, [{ actor: 'agent', text: 'Hi there' }])).toBe(
      "no transcript of the creator's turn was stored in the chat",
    );
  });

  it('rejects greeting audio even when the actual reply has a caption', () => {
    const reply = frame({ type: 'agent_text', turn_id: 'reply', text: 'Yes, I can.', final: true });
    const tally = tallyFrames([audio, creatorTurn, reply]);
    expect(tally.agentAudioFrames).toBe(1);
    expect(
      twoWayFailure(tally, 1.2, [
        { actor: 'creator', text: 'Hello' },
        { actor: 'agent', text: 'Yes, I can.' },
      ]),
    ).toBe('no agent audio streamed back after the creator spoke');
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
    expect(
      twoWayFailure(heard, 0, [
        { actor: 'creator', text: 'Hello' },
        { actor: 'agent', text: 'Yes, I can.' },
      ]),
    ).toBe('agent audio arrived but the app played none after the prompt');
  });

  it('fails two-way when the host reported an error, even with audio', () => {
    const tally = tallyFrames([creatorTurn, audio, frame({ type: 'error', code: 'transcript_store_failed' })]);
    expect(
      twoWayFailure(tally, 1, [
        { actor: 'creator', text: 'Hello' },
        { actor: 'agent', text: 'Yes, I can.' },
      ]),
    ).toBe('the voice socket sent errors: transcript_store_failed');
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
