import { EventEmitter } from 'node:events';
import { afterEach, expect, it, vi } from 'vitest';

const launchWebkit = vi.hoisted(() => vi.fn());
const pageExceededMemory = vi.hoisted(() => vi.fn(async () => false));
vi.mock('../src/browser.js', () => ({ launchWebkit }));
vi.mock('../src/browser-scope.js', () => ({ pageExceededMemory }));
import { checkReviewPlay } from '../src/review-play.js';

afterEach(() => {
  vi.useRealTimers();
  vi.clearAllMocks();
  pageExceededMemory.mockResolvedValue(false);
});

it('reports a scope OOM as a game failure instead of a tab crash', async () => {
  pageExceededMemory.mockResolvedValue(true);
  const browser = Object.assign(new EventEmitter(), {
    newContext: vi.fn(async () => {
      throw new Error('browser closed');
    }),
    close: vi.fn(async () => {}),
  });
  launchWebkit.mockResolvedValue(browser);
  expect(await checkReviewPlay('https://example.test/g/game')).toMatchObject({
    verdict: 'fail',
    reason: 'page exceeded 4 GB',
  });
});

it('taps the slice Play button before observing the exact scenario for 60 seconds', async () => {
  vi.useFakeTimers();
  const page = Object.assign(new EventEmitter(), {
    goto: vi.fn(async () => ({ ok: () => true })),
    getByRole: vi.fn(() => ({ waitFor: vi.fn(async () => {}), tap: tap })),
    frames: () => [],
    evaluate: vi.fn(async () => ({ seen: true, connected: true })),
  });
  const tap = vi.fn(async () => {});
  const context = {
    request: {
      get: vi.fn(async () => ({
        status: () => 200,
        ok: () => true,
        json: async () => ({ user: { id: 'viewer' } }),
      })),
    },
    addInitScript: vi.fn(),
    addCookies: vi.fn(),
    newPage: vi.fn(async () => page),
    close: vi.fn(async () => {}),
  };
  const browser = Object.assign(new EventEmitter(), {
    newContext: vi.fn(async () => context),
    close: vi.fn(async () => {}),
  });
  launchWebkit.mockResolvedValue(browser);
  const url = 'https://example.test/g/game/play?build=b1&scenario=one';
  const pending = checkReviewPlay(url, undefined, 'session=test-value');
  await vi.advanceTimersByTimeAsync(61_000);
  const result = await pending;
  expect(page.goto).toHaveBeenCalledWith(url, expect.any(Object));
  expect(page.getByRole).toHaveBeenCalledWith('button', { name: 'Play', exact: true });
  expect(tap).toHaveBeenCalledOnce();
  expect(context.addCookies).toHaveBeenCalledWith([
    { name: 'session', value: 'test-value', url: 'https://example.test', httpOnly: true },
  ]);
  expect(JSON.stringify(result)).not.toContain('test-value');
  expect(result).toMatchObject({ verdict: 'pass', browser: 'webkit', url });
  expect(result.durationMs).toBeGreaterThanOrEqual(60_000);
  expect(browser.newContext).toHaveBeenCalledWith(
    expect.objectContaining({
      viewport: { width: 390, height: 844 },
      deviceScaleFactor: 3,
      hasTouch: true,
    }),
  );
});

it('fails as a tab crash when the game frame disappears after its first frame', async () => {
  vi.useFakeTimers();
  const page = Object.assign(new EventEmitter(), {
    goto: vi.fn(async () => ({ ok: () => true })),
    frames: () => [],
    evaluate: vi
      .fn()
      .mockResolvedValueOnce({ seen: true, connected: true })
      .mockResolvedValue({ seen: true, connected: false }),
  });
  const context = { addInitScript: vi.fn(), newPage: vi.fn(async () => page), close: vi.fn(async () => {}) };
  const browser = Object.assign(new EventEmitter(), {
    newContext: vi.fn(async () => context),
    close: vi.fn(async () => {}),
  });
  launchWebkit.mockResolvedValue(browser);
  const pending = checkReviewPlay('https://example.test/g/game?build=b1');
  await vi.advanceTimersByTimeAsync(61_000);
  expect(await pending).toMatchObject({ verdict: 'fail', reason: 'WebKit tab crash' });
});

it('observes a full minute after a slow first frame', async () => {
  vi.useFakeTimers();
  const start = Date.now();
  const page = Object.assign(new EventEmitter(), {
    goto: vi.fn(async () => ({ ok: () => true })),
    frames: () => [],
    evaluate: vi.fn(async () => ({ seen: Date.now() - start >= 20_000, connected: true })),
  });
  const context = { addInitScript: vi.fn(), newPage: vi.fn(async () => page), close: vi.fn(async () => {}) };
  const browser = Object.assign(new EventEmitter(), {
    newContext: vi.fn(async () => context),
    close: vi.fn(async () => {}),
  });
  launchWebkit.mockResolvedValue(browser);
  const pending = checkReviewPlay('https://example.test/g/game?build=b1');
  await vi.advanceTimersByTimeAsync(81_000);
  const result = await pending;
  expect(result.verdict).toBe('pass');
  expect(result.durationMs).toBeGreaterThanOrEqual(80_000);
});

it('rejects a live generation that changes during observation', async () => {
  vi.useFakeTimers();
  const response = (version: string) => ({
    url: () => 'https://example.test/api/v1/games/game/live/42',
    ok: () => true,
    status: () => 200,
    request: () => ({ method: () => 'GET' }),
    json: async () => ({ version }),
  });
  const page = Object.assign(new EventEmitter(), {
    goto: vi.fn(async () => {
      page.emit('response', response('first'));
      await Promise.resolve();
      page.emit('response', response('second'));
      return { ok: () => true };
    }),
    frames: () => [],
    evaluate: vi.fn(async () => ({ seen: true, connected: true })),
  });
  const context = { addInitScript: vi.fn(), newPage: vi.fn(async () => page), close: vi.fn(async () => {}) };
  const browser = Object.assign(new EventEmitter(), {
    newContext: vi.fn(async () => context),
    close: vi.fn(async () => {}),
  });
  launchWebkit.mockResolvedValue(browser);
  const pending = checkReviewPlay('https://example.test/live/game/42');
  await vi.advanceTimersByTimeAsync(61_000);
  expect(await pending).toMatchObject({ verdict: 'fail', reason: 'live generation changed during the check' });
});

/** A shell page whose game frame started `started`, after a ready manifest that declared `declared`. */
function scenarioPage(declared: string[] | undefined, started: string | null | undefined) {
  const memory = { heap: null, images: 0 };
  const shell = { evaluate: vi.fn(async () => memory) };
  const game = {
    evaluate: vi.fn(async (read: () => unknown) => (String(read).includes('__gmScenario') ? started : memory)),
  };
  return Object.assign(new EventEmitter(), {
    goto: vi.fn(async () => ({ ok: () => true })),
    frames: () => [shell, game],
    mainFrame: () => shell,
    evaluate: vi.fn(async (read: () => unknown) =>
      String(read).includes('__reviewScenarios') ? declared : { seen: true, connected: true },
    ),
  });
}

async function runScenario(url: string, page: ReturnType<typeof scenarioPage>) {
  vi.useFakeTimers();
  const context = { addInitScript: vi.fn(), newPage: vi.fn(async () => page), close: vi.fn(async () => {}) };
  launchWebkit.mockResolvedValue(
    Object.assign(new EventEmitter(), { newContext: vi.fn(async () => context), close: vi.fn(async () => {}) }),
  );
  const pending = checkReviewPlay(url);
  await vi.advanceTimersByTimeAsync(61_000);
  return pending;
}

it('passes a scenario link whose game frame started that scenario', async () => {
  const result = await runScenario(
    'https://example.test/play/blobs?scenario=wave-3',
    scenarioPage(['wave-3'], 'wave-3'),
  );
  expect(result).toMatchObject({ verdict: 'pass' });
  expect(result.scenarioUnchecked).toBeUndefined();
});

it('fails a misspelt scenario link that opened the game without its scenario', async () => {
  const result = await runScenario('https://example.test/play/blobs?scenario=wave3', scenarioPage(['wave-3'], null));
  expect(result).toMatchObject({ verdict: 'fail', reason: 'scenario wave3 did not start (got none)' });
});

it('reports a scenario link unchecked when the build declares no scenarios', async () => {
  const result = await runScenario('https://example.test/play/old?scenario=wave-3', scenarioPage([], null));
  expect(result).toMatchObject({
    verdict: 'pass',
    scenarioUnchecked: 'scenario unchecked: the build declares no scenarios',
  });
});

it('fails a declared scenario build whose game frame cannot be read', async () => {
  const result = await runScenario(
    'https://example.test/play/blobs?scenario=wave-3',
    scenarioPage(['wave-3'], undefined),
  );
  expect(result).toMatchObject({ verdict: 'fail', reason: 'scenario wave-3 did not start (got unknown)' });
});

it('keeps the ready manifest scenarios the shell receives on its game port', async () => {
  const context = { addInitScript: vi.fn(), newPage: vi.fn(async () => Promise.reject(new Error('stop'))) };
  launchWebkit.mockResolvedValue(
    Object.assign(new EventEmitter(), { newContext: vi.fn(async () => context), close: vi.fn(async () => {}) }),
  );
  await checkReviewPlay('https://example.test/play/blobs?scenario=wave-3');
  const initScript = context.addInitScript.mock.calls[0]![0] as () => void;
  const onmessage = Object.getOwnPropertyDescriptor(MessagePort.prototype, 'onmessage')!;
  const shell = Object.assign(new EventTarget(), {}) as EventTarget & { __reviewScenarios?: string[] };
  vi.stubGlobal('window', shell);
  vi.stubGlobal('document', { querySelector: () => null, querySelectorAll: () => [] });
  const channel = new MessageChannel();
  try {
    initScript();
    const received = new Promise((resolve) => (channel.port1.onmessage = resolve));
    channel.port2.postMessage(
      JSON.stringify({ v: 1, id: 'g1', t: 'ready', payload: { manifest: { scenarios: ['wave-3', 7] } } }),
    );
    await received;
    expect(shell.__reviewScenarios).toEqual(['wave-3']);
  } finally {
    channel.port1.close();
    Object.defineProperty(MessagePort.prototype, 'onmessage', onmessage);
    vi.unstubAllGlobals();
  }
});

it('passes a snapshot link the app shell restored and fails one it could not open', async () => {
  const page = (opened: unknown) =>
    Object.assign(scenarioPage([], null), {
      evaluate: vi.fn(async (read: () => unknown) =>
        String(read).includes('__ogmSnapshot') ? opened : { seen: true, connected: true },
      ),
    });
  const link = 'https://example.test/g/cellar?build=build_1&snapshot=snap_1';
  expect(await runScenario(link, page({ id: 'snap_1', state: 'restored' }))).toMatchObject({ verdict: 'pass' });
  vi.useRealTimers();
  expect(await runScenario(link, page({ id: 'snap_1', state: 'failed' }))).toMatchObject({
    verdict: 'fail',
    reason: 'snapshot snap_1 did not open (got failed)',
  });
  vi.useRealTimers();
  expect(await runScenario(link, page(undefined))).toMatchObject({
    verdict: 'fail',
    reason: 'snapshot snap_1 did not open (got unknown)',
  });
});
