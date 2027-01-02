import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { command } from '../src/commands/qa/voice-e2e.js';
import { parseFlags } from '../src/flags.js';
import { voiceE2eStepsPassed } from '../src/qa-voice-e2e.js';
import { tempDir } from './helpers.js';

const { voiceE2e, executorVoiceE2e, release } = vi.hoisted(() => ({
  voiceE2e: vi.fn(),
  executorVoiceE2e: vi.fn(),
  release: vi.fn(),
}));

vi.mock('@ogm/gm-verify', async (original) => ({
  ...(await original<typeof import('@ogm/gm-verify')>()),
  acquireSlot: async () => ({ release }),
}));
vi.mock('../src/qa.js', async (original) => {
  const launch = (engine: string) => (_ctx: unknown, check: (browser: unknown) => unknown) => check({ engine });
  return {
    ...(await original<typeof import('../src/qa.js')>()),
    withBrowser: launch('chromium'),
    withWebkit: launch('webkit'),
  };
});
vi.mock('../src/qa-voice-e2e.js', async (original) => ({
  ...(await original<typeof import('../src/qa-voice-e2e.js')>()),
  voiceE2e,
}));
vi.mock('../src/qa-executor-voice.js', async (original) => ({
  ...(await original<typeof import('../src/qa-executor-voice.js')>()),
  executorVoiceE2e,
}));

const preview = 'https://preview.example.test';
const sha = 'a'.repeat(40);
const other = 'b'.repeat(40);
const email = 'qa-health-maker@example.test';
/** The deployment marker and the QA maker's identity. */
const served = () => Response.json({ sha, user: { id: 'u_qa', email }, capability: 'creator' });
const writeDeploymentVerdict = vi.fn();
const voiceResult = {
  steps: ['new-game-dictation', 'dictation', 'two-way'].map((name) => ({ name, ok: true })),
  cost: { characters: null, callSeconds: 0, audioSentSeconds: 0 },
  stills: [],
  writeDeploymentVerdict,
};

async function voiceCommand(...argv: string[]) {
  const cwd = tempDir();
  writeFileSync(join(cwd, 'web.env'), `OGM_WEB_PREVIEW_ORIGIN=${preview}\n`);
  writeFileSync(
    join(cwd, 'api.env'),
    'OGM_APP_ORIGIN=https://app.example.test\nOGM_API_PORT=4300\nOGM_INTERNAL_TOKEN=t\n',
  );
  writeFileSync(join(cwd, 'qa.env'), `OGM_QA_EMAIL=${email}\nOGM_QA_SESSION_COOKIE_NAME=s\nOGM_QA_SESSION_COOKIE=v\n`);
  const { args, flags } = parseFlags(command.name, command.flags, argv);
  const out: string[] = [];
  const err: string[] = [];
  const code = await command.run(
    {
      cwd,
      env: { OGM_ENV_DIR: cwd },
      assetsRoot: null,
      skillsDir: null,
      config: { verifySoftwareGl: false, verifyQueue: false },
      json: flags.json === true,
      limit: 0,
      fields: null,
      out: (line) => out.push(line),
      err: (line) => err.push(line),
      emit: vi.fn(),
      blobRoot: null,
      blocklistFile: null,
    },
    args,
    flags,
  );
  return { code, out, err };
}

beforeEach(() => {
  voiceE2e.mockImplementation(async (_browser, { out }) => ({ ...voiceResult, clip: join(out, 'voice.webm') }));
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetAllMocks();
});

it.each([
  { args: ['--sha', sha.slice(0, 12)], evidence: 'voice-e2e', browser: 'chromium' },
  { args: ['--browser', 'webkit'], evidence: 'voice-e2e-webkit', browser: 'webkit' },
])('uses the preview deployment SHA to identify $browser evidence', async ({ args, evidence, browser }) => {
  const fetcher = vi.fn(async () => served());
  vi.stubGlobal('fetch', fetcher);

  const { code, out } = await voiceCommand(...args, '--json');

  expect(code).toBe(0);
  const outDir = `assets-local/review/app/${evidence}/${sha}`;
  expect(JSON.parse(out[0]!)).toMatchObject({ ok: true, sha, out: outDir });
  expect(fetcher).toHaveBeenCalledTimes(4);
  // An unfinished New Game of an earlier run would cover the chat with the offer to continue it.
  expect(fetcher).toHaveBeenCalledWith(
    `${preview}/api/v1/new-game/unfinished`,
    expect.objectContaining({ method: 'DELETE', headers: { cookie: 's=v', 'x-ogm-expected-user-id': 'u_qa' } }),
  );
  expect(fetcher).toHaveBeenCalledWith(`${preview}/ogm-build.json`, expect.anything());
  expect(voiceE2e).toHaveBeenCalledWith(
    { engine: browser },
    expect.objectContaining({ origin: preview, browser, deploymentSha: sha, out: expect.stringContaining(outDir) }),
  );
  expect(writeDeploymentVerdict).toHaveBeenCalledOnce();
  expect(writeDeploymentVerdict).toHaveBeenCalledWith(true);
});

it('identifies a network failure at the deployment marker before opening the browser', async () => {
  const cause = { code: 'ETIMEDOUT' };
  vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('fetch failed', { cause })));

  const { code, err } = await voiceCommand();

  expect(code).toBe(1);
  expect(err.join('\n')).toContain('could not read the web deployment marker (ETIMEDOUT)');
  expect(voiceE2e).not.toHaveBeenCalled();
});

it('rejects a different deployment before starting a browser workflow', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => Response.json({ sha })),
  );

  const { code, out, err } = await voiceCommand('--sha', other);

  expect(code).toBe(1);
  expect(out.at(-1)).toBe('exit=1 qa-voice-e2e');
  expect(err.join('\n')).toContain(`expected web build ${other}, preview serves ${sha}`);
  expect(voiceE2e).not.toHaveBeenCalled();
  expect(release).toHaveBeenCalledOnce();
});

it.each([
  ['changed', Response.json({ sha: other }), `web build changed during voice E2E from ${sha} to ${other}`],
  ['unavailable', new Response(null, { status: 503 }), 'deployment marker returned 503'],
])('leaves the browser report unverified when the final deployment marker is %s', async (_case, response, error) => {
  const fetcher = vi.fn(async () => (voiceE2e.mock.calls.length ? response : served()));
  vi.stubGlobal('fetch', fetcher);

  const { code, err } = await voiceCommand('--sha', sha);

  expect(voiceE2e).toHaveBeenCalledOnce();
  expect(code).toBe(1);
  expect(err.join('\n')).toContain(error);
  expect(writeDeploymentVerdict).not.toHaveBeenCalled();
});

it('fails a successful build workflow when its clip is missing', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => served()),
  );
  voiceE2e.mockResolvedValue(voiceResult);

  const { code, err } = await voiceCommand();

  expect(code).toBe(1);
  expect(err.join('\n')).toContain('missing the run clip');
  expect(writeDeploymentVerdict).toHaveBeenCalledWith(true);
});

// The shared preview's owner is not the QA account (#3458): a refused Executor thread is a check that could not run
// (exit 3, unchecked in ogm-qa-mvp), not a 20 s click timeout filed as a product failure.
it('reports the Executor target unchecked when the API refuses the QA session the owner-only thread', async () => {
  const fetcher = vi.fn(async (url: string) =>
    url.endsWith('/api/v1/me/executor/thread')
      ? Response.json({ error: 'forbidden' }, { status: 403 })
      : Response.json({ sha }),
  );
  vi.stubGlobal('fetch', fetcher);

  const { code, out, err } = await voiceCommand('--target', 'executor');

  expect(code).toBe(3);
  expect(out.at(-1)).toBe('exit=3 qa-voice-e2e');
  expect(err.join('\n')).toContain('unchecked: the QA session does not own this instance');
  expect(fetcher).toHaveBeenCalledWith(
    `${preview}/api/v1/me/executor/thread`,
    expect.objectContaining({ headers: { cookie: 's=v' } }),
  );
  expect(release).toHaveBeenCalledOnce();
});

it('fails the Executor target when its thread is unavailable for another reason', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) =>
      url.endsWith('/api/v1/me/executor/thread') ? new Response(null, { status: 503 }) : Response.json({ sha }),
    ),
  );

  const { code, err } = await voiceCommand('--target', 'executor');

  expect(code).toBe(1);
  expect(err.join('\n')).toContain('Executor thread returned 503');
});

it('runs the Executor browser check once the thread opens for the QA session', async () => {
  const fetcher = vi.fn(async () => Response.json({ sha }));
  vi.stubGlobal('fetch', fetcher);
  executorVoiceE2e.mockResolvedValue({
    steps: ['executor-text', 'executor-dictation', 'executor-two-way'].map((name) => ({ name, ok: true })),
    cost: voiceResult.cost,
    stills: [],
    clip: 'executor-voice-e2e.webm',
    writeDeploymentVerdict,
  });

  const { code } = await voiceCommand('--target', 'executor');

  expect(code).toBe(0);
  expect(fetcher).toHaveBeenCalledWith(`${preview}/api/v1/me/executor/thread`, expect.anything());
  expect(executorVoiceE2e).toHaveBeenCalledOnce();
  expect(writeDeploymentVerdict).toHaveBeenCalledWith(true);
});

it('fails a successful Executor workflow when its recording is missing', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => Response.json({ sha })),
  );
  executorVoiceE2e.mockResolvedValue({
    steps: ['executor-text', 'executor-dictation', 'executor-two-way'].map((name) => ({ name, ok: true })),
    cost: voiceResult.cost,
    stills: [],
    writeDeploymentVerdict,
  });

  const { code, err } = await voiceCommand('--target', 'executor');
  expect(code).toBe(1);
  expect(err.join('\n')).toContain('missing the run clip');
});

it('never probes the Executor thread for the build target', async () => {
  const fetcher = vi.fn(async () => Response.json({ sha }));
  vi.stubGlobal('fetch', fetcher);

  await voiceCommand();

  expect(fetcher).not.toHaveBeenCalledWith(`${preview}/api/v1/me/executor/thread`, expect.anything());
});

it('fails the Executor target when its thread cannot be reached', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => {
      if (url.endsWith('/api/v1/me/executor/thread'))
        throw new TypeError('fetch failed', { cause: { code: 'ECONNRESET' } });
      return Response.json({ sha });
    }),
  );

  const { code, err } = await voiceCommand('--target', 'executor');

  expect(code).toBe(1);
  expect(err.join('\n')).toContain('could not reach the Executor thread (ECONNRESET)');
  expect(executorVoiceE2e).not.toHaveBeenCalled();
});

it('leaves the New Game of any other account alone', async () => {
  const fetcher = vi.fn(async () => Response.json({ sha, user: { id: 'u_other', email: 'someone@example.test' } }));
  vi.stubGlobal('fetch', fetcher);

  const { code } = await voiceCommand();

  expect(code).toBe(1);
  expect(fetcher).not.toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ method: 'DELETE' }));
  expect(voiceE2e).not.toHaveBeenCalled();
});

it('says below each failed step what the voice service sent for it', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => served()),
  );
  const steps = [
    { name: 'new-game-dictation', ok: true },
    { name: 'dictation', ok: false, failure: 'Voice could not start.', voiceErrors: ['provider_quota'] },
    { name: 'two-way', ok: false, failure: 'the button did not react', voiceErrors: [] },
  ];
  voiceE2e.mockImplementation(async (_browser, { out }) => ({ ...voiceResult, steps, clip: join(out, 'voice.webm') }));

  const { code, out } = await voiceCommand();

  expect(code).toBe(1);
  expect(out.slice(1, 6)).toEqual([
    'new-game-dictation pass',
    'dictation fail: Voice could not start.',
    '  voice service errors: provider_quota',
    'two-way fail: the button did not react',
    '  voice service errors: none',
  ]);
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
