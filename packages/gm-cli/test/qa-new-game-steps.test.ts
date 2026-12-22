import { describe, expect, it, vi } from 'vitest';
import { newGameSteps } from '../src/qa-new-game-steps.js';
import { dictateNewGameTurn } from '../src/qa-new-game-voice.js';

vi.mock('../src/qa-new-game-voice.js', () => ({
  prepareNewGameVoice: vi.fn(),
  dictateNewGameTurn: vi.fn(),
}));

type Page = Parameters<typeof newGameSteps>[0];
type Handler = Parameters<Page['route']>[1];
type Route = Parameters<Handler>[0];
type ResponseEvent = { url(): string; request(): { method(): string }; ok(): boolean; status(): number };
const gamePath = '/api/v1/games';
const jobPath = '/api/v1/jobs';
const origin = 'http://127.0.0.1';
const draftChat = '/api/v1/jobs/draft%3Ad_qa/chat';

function submission({ gameStatus = 201, showAgreement = true, delayGreeting = false } = {}) {
  const delivered: Array<{ path: string; status: number }> = [];
  let visibleReplies = delayGreeting ? 0 : 1;
  let greet!: () => void;
  const greeting = new Promise<void>((resolve) => {
    greet = () => {
      visibleReplies += 1;
      resolve();
    };
  });
  const send = vi.fn(async () => {
    if (send.mock.calls.length === 1) {
      onResponse?.({
        url: () => origin + draftChat,
        request: () => ({ method: () => 'POST' }),
        ok: () => true,
        status: () => 200,
      });
    }
    if (send.mock.calls.length === 1 || showAgreement) visibleReplies += 1;
  });
  vi.mocked(dictateNewGameTurn).mockImplementation(async () => {
    visibleReplies += 1;
    return 'Make the sky blue.';
  });
  let intercept: Handler;
  let onResponse: ((event: ResponseEvent) => void) | undefined;
  let talking = false;
  const post = async (path: string, status: number, body: object) => {
    const request = () => ({ url: () => origin + path, method: () => 'POST' });
    const response = { status: () => status, ok: () => status < 400, json: async () => body };
    let deliveredStatus: number | undefined;
    await intercept({
      request,
      fetch: async () => response,
      fulfill: async (options: { status?: number; response?: typeof response }) => {
        deliveredStatus = options.status ?? options.response!.status();
        delivered.push({ path, status: deliveredStatus });
        onResponse?.({ url: request().url, request, ok: () => status < 400, status: () => status });
      },
    } as unknown as Route);
    return deliveredStatus;
  };
  const locator = {
    click: vi.fn(),
    scrollIntoViewIfNeeded: vi.fn(),
    waitFor: vi.fn(),
    isVisible: () => true,
    fill: vi.fn(),
    or: () => ({ first: () => locator }),
  };
  const waitForReply = (index: number) => ({
    waitFor: async () => {
      if (index === 0 && visibleReplies === 0) await greeting;
      if (index >= visibleReplies) throw new Error('builder did not send a visible reply');
    },
  });
  const page = {
    goto: vi.fn(),
    locator: vi.fn((selector: string) =>
      selector === '.asset-browser-track'
        ? { getByRole: () => ({ first: () => locator }) }
        : { count: () => visibleReplies, first: () => waitForReply(0), nth: waitForReply },
    ),
    getByRole: (_role: string, { name }: { name: string }) => {
      if (name === 'Talk it through')
        return {
          waitFor: () => {
            talking = true;
          },
        };
      if (name === 'Send' && talking) return { click: send };
      if (name !== 'Make the plan') return locator;
      return {
        click: async () => {
          const body = gameStatus === 201 ? { id: 'g_123' } : { details: { gameId: 'g_123' } };
          if ((await post(gamePath, gameStatus, body)) === 201) {
            await post(jobPath, 202, { jobId: 'j_123' });
          }
        },
      };
    },
    waitForFunction: vi.fn(),
    waitForURL: vi.fn(),
    route: (_pattern: RegExp, handler: Handler) => {
      intercept = handler;
    },
    unroute: vi.fn(),
    waitForResponse: (matches: (event: ResponseEvent) => boolean) =>
      new Promise<ResponseEvent>((resolve) => {
        onResponse = (event) => {
          if (matches(event)) resolve(event);
        };
      }),
  } as unknown as Page;
  return { delivered, greet, page, send };
}

describe('New Game QA receipt recording', () => {
  it('waits for the builder greeting before asking for a recommendation', async () => {
    const { greet, page, send } = submission({ delayGreeting: true });
    const run = newGameSteps(page, origin, vi.fn(), vi.fn());

    try {
      await vi.waitFor(() => expect(page.locator).toHaveBeenCalledWith('.talk-log .ogm-message-agent'));
      expect(send).not.toHaveBeenCalled();
    } finally {
      greet();
      await run;
    }
    expect(send).toHaveBeenCalledTimes(2);
  });

  it('admits the agreed plan when the second turn has no visible assistant text', async () => {
    const { page, send } = submission({ showAgreement: false });
    await expect(newGameSteps(page, origin, vi.fn(), vi.fn())).resolves.toMatchObject({
      gameId: 'g_123',
      requestId: 'j_123',
    });
    expect(send).toHaveBeenCalledTimes(2);
    expect(dictateNewGameTurn).toHaveBeenCalledWith(page, draftChat);
  });

  it('captures the sound choice, font, logo and background before Talk', async () => {
    const { page } = submission();
    const still = vi.fn();
    await newGameSteps(page, origin, still, vi.fn());
    expect(still.mock.calls.map(([name]) => name).slice(-10)).toEqual([
      'sound',
      'sound-pick',
      'fonts',
      'logo',
      'logo-selected',
      'background',
      'talk',
      'talk-dictation',
      'conversation',
      'library',
    ]);
  });

  it('records the game ID before letting the page continue admission', async () => {
    const { delivered, page } = submission();
    let release!: () => void;
    const pending = new Promise<void>((resolve) => {
      release = resolve;
    });
    const created = vi.fn(() => pending);
    const run = newGameSteps(page, origin, vi.fn(), created);

    try {
      await vi.waitFor(() => expect(created).toHaveBeenCalledWith({ id: 'g_123', ok: true, status: 201 }));
      expect(delivered).toEqual([]);
    } finally {
      release();
    }
    await expect(run).resolves.toMatchObject({ gameId: 'g_123', requestId: 'j_123' });
    expect(delivered).toEqual([
      { path: gamePath, status: 201 },
      { path: jobPath, status: 202 },
    ]);
  });

  it('reports receipt recording errors and prevents job admission', async () => {
    const { delivered, page } = submission();
    const failure = new Error('could not persist the QA manifest');
    await expect(newGameSteps(page, origin, vi.fn(), vi.fn().mockRejectedValue(failure))).rejects.toBe(failure);
    expect(delivered).toEqual([{ path: gamePath, status: 500 }]);
  });

  it('records the partially created game ID before reporting provisioning failure', async () => {
    const { delivered, page } = submission({ gameStatus: 502 });
    const created = vi.fn(() => {
      expect(delivered).toEqual([]);
    });
    await expect(newGameSteps(page, origin, vi.fn(), created)).rejects.toThrow('game creation returned 502');
    expect(created).toHaveBeenCalledWith({ id: 'g_123', ok: false, status: 502 });
    expect(delivered).toEqual([{ path: gamePath, status: 502 }]);
  });
});
