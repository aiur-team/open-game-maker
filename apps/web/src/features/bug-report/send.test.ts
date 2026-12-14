import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

type BugReport = typeof import('./index');

let bug: BugReport;
const QUEUE = 'ogm.reports.queue';
const queued = () => JSON.parse(localStorage.getItem(QUEUE) ?? '[]') as unknown[];
const created = () =>
  new Response(JSON.stringify({ reportId: 'r1', signature: 's', route: 'platform' }), {
    status: 201,
    headers: { 'content-type': 'application/json' },
  });

beforeEach(async () => {
  vi.resetModules();
  localStorage.clear();
  bug = await import('./index');
});

afterEach(() => vi.unstubAllGlobals());

describe('sendReport', () => {
  it('omits captured errors when filing a live-review text report', async () => {
    const fetchMock = vi.fn(async () => created());
    vi.stubGlobal('fetch', fetchMock);
    bug.setBugContext({ gameId: 'g1', buildHash: 'live-12' });
    bug.captureError(new Error('old error'));
    await bug.sendReport({ text: 'stuck', liveTicket: '12', skipRepair: true, omitError: true });
    const body = JSON.parse((fetchMock.mock.calls[0] as unknown as [string, RequestInit])[1].body as string);
    expect(body).toMatchObject({ liveTicket: '12', text: 'stuck' });
    expect(body).not.toHaveProperty('error');
    expect(body).not.toHaveProperty('omitError');
  });
  it('attaches the current game screenshot and ignores a stale registration', async () => {
    const fetchMock = vi.fn(async () => created());
    vi.stubGlobal('fetch', fetchMock);
    bug.setBugContext({ gameId: 'g1', buildHash: 'b1' });
    const stop = bug.registerReportCapture('g1', async () => 'data:image/webp;base64,UklGRg==');
    await bug.sendReport({ text: 'stuck' });
    expect(JSON.parse((fetchMock.mock.calls[0] as unknown as [string, RequestInit])[1].body as string)).toMatchObject({
      screenshot: 'data:image/webp;base64,UklGRg==',
    });
    stop();
    await bug.sendReport({ text: 'again' });
    expect(
      JSON.parse((fetchMock.mock.calls[1] as unknown as [string, RequestInit])[1].body as string),
    ).not.toHaveProperty('screenshot');
  });
  it('does not take an automatic screenshot after the player excludes the preview', async () => {
    const fetchMock = vi.fn(async () => created());
    vi.stubGlobal('fetch', fetchMock);
    const capture = vi.fn().mockResolvedValue('data:image/webp;base64,UklGRg==');
    bug.registerReportCapture('g1', capture);
    bug.setBugContext({ gameId: 'g1' });

    await bug.sendReport({ text: 'stuck', omitScreenshot: true });

    const body = JSON.parse((fetchMock.mock.calls[0] as unknown as [string, RequestInit])[1].body as string);
    expect(capture).not.toHaveBeenCalled();
    expect(body).toEqual({ gameId: 'g1', text: 'stuck' });
  });
  it('files the report with the screen context and leaves nothing queued', async () => {
    const fetchMock = vi.fn(async () => created());
    vi.stubGlobal('fetch', fetchMock);
    bug.setBugContext({ gameId: 'g1', releaseId: 'rel1', buildHash: 'b_1f2e3d4c' });

    await expect(bug.sendReport({ text: 'the door is stuck' })).resolves.toEqual({
      reportId: 'r1',
      signature: 's',
      route: 'platform',
    });

    expect(queued()).toEqual([]);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('/api/v1/reports');
    expect(JSON.parse(init.body as string)).toEqual({
      gameId: 'g1',
      releaseId: 'rel1',
      buildHash: 'b_1f2e3d4c',
      text: 'the door is stuck',
    });
  });

  it('uses the error recorded with the report even if the screen has encountered another error', async () => {
    const fetchMock = vi.fn<typeof fetch>(async () => created());
    vi.stubGlobal('fetch', fetchMock);
    bug.captureError(new Error('original failure'));
    const error = bug.lastReportError();
    bug.captureError(new Error('later failure'));

    await bug.sendReport({ text: 'the door is stuck' }, { context: { gameId: 'g1', buildHash: 'b1' }, error });

    const body = JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body));
    expect(body.error).toMatchObject({ message: 'original failure' });
  });

  it('keeps the report when the network is down', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new TypeError('Failed to fetch');
      }),
    );

    await expect(bug.sendReport({ text: 'the door is stuck' })).resolves.toEqual({ queued: true });

    expect(queued()).toEqual([{ text: 'the door is stuck' }]);
  });

  it('rejects an old API response that did not acknowledge captures', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => created()),
    );
    const captures = [{ label: 'Now', image: 'data:image/webp;base64,YWJj' }];
    const { ReportCaptureRejected } = await import('./send');
    const failure = await bug.sendReport({ text: 'stuck', captures }).catch((error: unknown) => error);
    expect(failure).toMatchObject({ message: 'report_captures_not_stored' });
    expect(failure).not.toBeInstanceOf(ReportCaptureRejected);
    expect(queued()).toEqual([]);
  });

  it('identifies a screenshot payload rejected before storage', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(null, { status: 413 })));
    const { ReportCaptureRejected } = await import('./send');
    const captures = [{ label: 'Now', image: 'data:image/webp;base64,YWJj' }];
    await expect(bug.sendReport({ text: 'stuck', captures })).rejects.toBeInstanceOf(ReportCaptureRejected);
    expect(queued()).toEqual([]);
  });

  it('fails for retry instead of dropping recent captures when offline', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new TypeError('offline');
      }),
    );
    const captures = [{ label: 'Now', image: 'data:image/webp;base64,YWJj' }];
    await expect(bug.sendReport({ text: 'stuck', captures })).rejects.toThrow('offline');
    expect(queued()).toEqual([]);
  });

  it('does not persist a screenshot in the shared offline queue', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new TypeError('offline');
      }),
    );
    bug.setBugContext({ gameId: 'g1', buildHash: 'b1' });
    bug.registerReportCapture('g1', async () => 'data:image/webp;base64,UklGRg==');
    await expect(bug.sendReport({ text: 'stuck' })).resolves.toEqual({ queued: true });
    expect(JSON.stringify(queued())).not.toContain('data:image');
  });

  it('keeps the report while the reports route is not deployed', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('', { status: 404 })),
    );

    await expect(bug.sendReport({ text: 'x' })).resolves.toEqual({ queued: true });
    expect(queued()).toHaveLength(1);
  });

  it('reports a live review authorization 404 instead of queuing it', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('', { status: 404 })),
    );
    await expect(bug.sendReport({ text: 'x', liveTicket: '12', skipRepair: true })).rejects.toMatchObject({
      status: 404,
    });
    expect(queued()).toEqual([]);
  });

  it('leaves an offline live report in the composer for retry', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new TypeError('offline');
      }),
    );
    await expect(bug.sendReport({ text: 'x', liveTicket: '12', skipRepair: true })).rejects.toThrow('offline');
    expect(queued()).toEqual([]);
  });

  it('does not queue a report the server rejected as invalid', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('', { status: 400 })),
    );

    await expect(bug.sendReport({ text: 'x' })).rejects.toMatchObject({ status: 400 });
    expect(queued()).toEqual([]);
  });
});

describe('flushQueue', () => {
  it('sends a report kept from an earlier visit and clears it', async () => {
    localStorage.setItem(QUEUE, JSON.stringify([{ text: 'from last time' }]));
    const fetchMock = vi.fn(async () => created());
    vi.stubGlobal('fetch', fetchMock);

    await bug.flushQueue();

    expect(fetchMock).toHaveBeenCalledOnce();
    expect(localStorage.getItem(QUEUE)).toBeNull();
  });

  it('keeps it for the next load while the route is still unreachable', async () => {
    localStorage.setItem(QUEUE, JSON.stringify([{ text: 'from last time' }]));
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('', { status: 503 })),
    );

    await bug.flushQueue();

    expect(queued()).toEqual([{ text: 'from last time' }]);
  });
});

describe('error capture', () => {
  it('includes route and game context when a screen boundary catches an error', async () => {
    const fetchMock = vi.fn(async () => created());
    vi.stubGlobal('fetch', fetchMock);

    bug.captureError(new RangeError('bad tile'), { route: '/games', gameId: 'g1' });
    await bug.sendReport({});

    const body = JSON.parse((fetchMock.mock.calls[0] as unknown as [string, RequestInit])[1].body as string);
    expect(body.gameId).toBe('g1');
    expect(body.error).toMatchObject({ type: 'RangeError', message: '/games · game g1 — bad tile' });
  });

  it('does not carry an earlier game into a crash on a game-less route', async () => {
    const fetchMock = vi.fn(async () => created());
    vi.stubGlobal('fetch', fetchMock);
    bug.setBugContext({ gameId: 'old-game', buildHash: 'old-build' });

    bug.captureError(new Error('bad form'), { route: '/new' });
    await bug.sendReport({});

    const body = JSON.parse((fetchMock.mock.calls[0] as unknown as [string, RequestInit])[1].body as string);
    expect(body).not.toHaveProperty('gameId');
    expect(body).not.toHaveProperty('buildHash');
    expect(body.error).toMatchObject({ message: '/new — bad form' });
  });

  it('attaches the last uncaught error summary to the next report', async () => {
    const fetchMock = vi.fn(async () => created());
    vi.stubGlobal('fetch', fetchMock);
    bug.installErrorCapture();
    const error = new RangeError('bad tile');
    window.dispatchEvent(new ErrorEvent('error', { error, message: error.message }));

    await bug.sendReport({ text: 'crashed' });

    const body = JSON.parse((fetchMock.mock.calls[0] as unknown as [string, RequestInit])[1].body as string);
    expect(body.error).toMatchObject({ type: 'RangeError', message: 'bad tile' });
    expect(body.error.frames.length).toBeLessThanOrEqual(5);
  });

  it('sends captured stack frames in the report API format', async () => {
    const fetchMock = vi.fn(async () => created());
    vi.stubGlobal('fetch', fetchMock);
    const error = new Error('crashed');
    error.stack =
      'Error: crashed\n    at run (https://example.test/g/a/main.js:12:34)\nrun@https://example.test/g/a/other.js:56:78';
    bug.captureError(error);
    await bug.sendReport({ text: 'crashed' });
    const body = JSON.parse((fetchMock.mock.calls[0] as unknown as [string, RequestInit])[1].body as string);
    expect(body.error.frames).toEqual([
      { file: 'https://example.test/g/a/main.js', line: 12, col: 34 },
      { file: 'https://example.test/g/a/other.js', line: 56, col: 78 },
    ]);
  });
});
