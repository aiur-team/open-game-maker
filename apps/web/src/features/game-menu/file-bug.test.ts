import { beforeEach, describe, expect, it, vi } from 'vitest';

const { upload, post } = vi.hoisted(() => ({ upload: vi.fn(), post: vi.fn() }));
vi.mock('../build-chat/attachments', () => ({ uploadChatAttachment: upload }));
vi.mock('../../lib/api/client', () => ({ api: post }));

import { fileBug, REPORT_TEXT_MAX } from './file-bug';

const target = { gameId: 'g1', branchId: 'main' };
const bug = { text: 'The goblin froze', log: 'game g1\nbuild b1', attempt: 'a1' };

describe('filing a bug from the play menu (#1326)', () => {
  beforeEach(() => {
    upload.mockReset();
    post.mockReset();
  });

  it('includes all recent captures in a player report', async () => {
    const report = vi.fn().mockResolvedValue({ reportId: 'report-1' });
    const captures = [
      { label: 'Now', image: 'data:image/webp;base64,YWJj' },
      { label: '−5 s', image: 'data:image/webp;base64,ZGVm' },
      { label: '−10 s', image: 'data:image/webp;base64,Z2hp' },
      { label: '−15 s', image: 'data:image/webp;base64,amts' },
    ];
    await fileBug({ admit: vi.fn(), report }, { ...target, owner: false }, { ...bug, captures });
    expect(report).toHaveBeenCalledWith(expect.objectContaining({ captures }));
  });

  it('does not upload duplicate images when an owner retries a failed report', async () => {
    const report = vi.fn().mockRejectedValueOnce(new TypeError('offline')).mockResolvedValueOnce({ reportId: 'r1' });
    const admit = vi.fn().mockResolvedValue({ kind: 'accepted', jobId: 'job-7' });
    upload.mockResolvedValue({ id: 'image-1' });
    const captures = [{ label: 'Now', image: 'data:image/webp;base64,YWJj' }];
    await expect(fileBug({ admit, report }, { ...target, owner: true }, { ...bug, captures })).rejects.toThrow(
      'offline',
    );
    expect(upload).not.toHaveBeenCalled();
    expect(admit).not.toHaveBeenCalled();
    await fileBug({ admit, report }, { ...target, owner: true }, { ...bug, captures });
    expect(upload).not.toHaveBeenCalled();
  });

  it('attaches a bounded replay record to the admitted repair conversation', async () => {
    upload.mockImplementation(async (_jobId: string, file: File) => ({ id: file.name }));
    const admit = vi.fn().mockResolvedValue({ kind: 'accepted', jobId: 'job-7' });
    const replay = {
      version: 1 as const,
      meta: {
        game: 'g1',
        buildId: 'b1',
        seed: 11,
        mode: 'play',
        device: { w: 390, h: 844, dpr: 2 },
        replayable: true,
      },
      inputs: [],
      keyframes: [{ tick: 0, state: {}, fingerprint: '0'.repeat(64) }],
      events: [],
    };

    await fileBug({ admit, report: vi.fn() }, { ...target, owner: true }, { ...bug, replay });

    expect(upload).toHaveBeenCalledOnce();
    const [, file, mime] = upload.mock.calls[0]!;
    expect(file.name).toBe('game-session.replay.json');
    expect(mime).toBe('application/json');
    expect(file.size).toBeGreaterThan(0);
    expect(post).toHaveBeenCalledWith(
      '/jobs/job-7/chat',
      expect.objectContaining({ json: { text: 'Game session replay', attachments: [file.name] } }),
    );
  });

  it.each(['repair admission', 'replay upload'])('stops replay delivery if cancelled during %s', async (stage) => {
    const replay = {
      version: 1 as const,
      meta: {
        game: 'g1',
        buildId: 'b1',
        seed: 11,
        mode: 'play',
        device: { w: 390, h: 844, dpr: 2 },
        replayable: true,
      },
      inputs: [],
      keyframes: [],
      events: [],
    };
    const controller = new AbortController();
    const admission = { kind: 'accepted' as const, jobId: 'job-7' };
    let finish!: () => void;
    const pending = new Promise<void>((resolve) => {
      finish = resolve;
    });
    const admit = vi.fn(async () => {
      if (stage === 'repair admission') await pending;
      return admission;
    });
    upload.mockImplementation(async () => {
      if (stage === 'replay upload') await pending;
      return { id: 'replay-1' };
    });

    const result = fileBug(
      { admit, report: vi.fn() },
      { ...target, owner: true },
      { ...bug, replay, signal: controller.signal },
    );
    await vi.waitFor(() => expect(stage === 'repair admission' ? admit : upload).toHaveBeenCalledOnce());
    controller.abort();
    finish();
    await expect(result).resolves.toEqual({ jobId: admission.jobId });

    if (stage === 'repair admission') expect(upload).not.toHaveBeenCalled();
    else expect(upload.mock.calls[0]?.[3]?.aborted).toBe(true);
    expect(post).not.toHaveBeenCalled();
  });

  it('stores the replay bundle with a regular player report', async () => {
    const replay = {
      version: 1 as const,
      meta: {
        game: 'g1',
        buildId: 'b1',
        seed: 11,
        mode: 'play',
        device: { w: 390, h: 844, dpr: 2 },
        replayable: true,
      },
      inputs: [],
      keyframes: [],
      events: [],
    };
    const report = vi.fn().mockResolvedValue({ reportId: 'report-1' });

    await fileBug({ admit: vi.fn(), report }, { ...target, owner: false }, { ...bug, replay });

    expect(post).toHaveBeenCalledWith('/reports/report-1/bundle', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(replay),
      signal: expect.any(AbortSignal),
    });
  });

  it('warns without report data when replay storage fails', async () => {
    const replay = {
      version: 1 as const,
      meta: {
        game: 'g1',
        buildId: 'b1',
        seed: 11,
        mode: 'play',
        device: { w: 390, h: 844, dpr: 2 },
        replayable: true,
      },
      inputs: [],
      keyframes: [{ tick: 0, state: {}, fingerprint: '0'.repeat(64) }],
      events: [],
    };
    const report = vi.fn().mockResolvedValue({ reportId: 'report-1' });
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    post.mockRejectedValueOnce(new Error('storage unavailable'));

    await expect(fileBug({ admit: vi.fn(), report }, { ...target, owner: false }, { ...bug, replay })).resolves.toEqual(
      {},
    );

    expect(warn).toHaveBeenCalledWith('Game replay attachment could not be stored with the report.');
    warn.mockRestore();
  });

  it('gives the owner an agent: a fix job whose chat opens with the bug and its log', async () => {
    const admit = vi.fn().mockResolvedValue({ kind: 'accepted', jobId: 'job-7' });
    const report = vi.fn();

    expect(await fileBug({ admit, report }, { ...target, owner: true }, bug)).toEqual({ jobId: 'job-7' });

    const request = admit.mock.calls[0]![0];
    // Admission makes an `edit:` request's summary the conversation's first message.
    expect(request.idempotencyKey).toBe('edit:bug-a1');
    expect(request.plan.summary).toBe('Bug: The goblin froze\n\nLog:\ngame g1\nbuild b1');
    expect(request.plan.title).toBe('Bug: The goblin froze');
    expect(report).toHaveBeenCalledWith({
      text: 'The goblin froze\n\ngame g1\nbuild b1',
      skipRepair: true,
      requestKey: 'bug-a1',
    });
  });

  it('sends a retry of the same bug with the same key, so a lost response never files it twice', async () => {
    const admit = vi.fn().mockResolvedValue({ kind: 'accepted', jobId: 'job-7' });
    await fileBug({ admit, report: vi.fn() }, { ...target, owner: true }, bug);
    await fileBug({ admit, report: vi.fn() }, { ...target, owner: true }, bug);
    expect(admit.mock.calls[0]![0].idempotencyKey).toBe(admit.mock.calls[1]![0].idempotencyKey);
  });

  it('fails loudly when Energy refuses the fix job', async () => {
    const admit = vi.fn().mockResolvedValue({ kind: 'refused' });
    await expect(fileBug({ admit, report: vi.fn() }, { ...target, owner: true }, bug)).rejects.toThrow(
      'bug_not_admitted',
    );
  });

  it("reports a player's bug without promising a conversation they cannot open", async () => {
    const admit = vi.fn();
    const report = vi.fn().mockResolvedValue({ reportId: 'r1', jobId: 'repair-1' });

    expect(await fileBug({ admit, report }, { ...target, owner: false }, bug)).toEqual({});

    expect(admit).not.toHaveBeenCalled();
    expect(report).toHaveBeenCalledWith({
      text: 'The goblin froze\n\ngame g1\nbuild b1',
      skipRepair: true,
      requestKey: 'bug-a1',
    });
  });

  it('keeps the description whole when the log has to be cut to fit a report', async () => {
    const report = vi.fn().mockResolvedValue({ queued: true });
    await fileBug({ admit: vi.fn(), report }, { ...target, owner: false }, { ...bug, log: 'x'.repeat(5000) });
    const sent = report.mock.calls[0]![0].text as string;
    expect(sent).toHaveLength(REPORT_TEXT_MAX);
    expect(sent.startsWith('The goblin froze\n\n')).toBe(true);
  });

  it('keeps the full snapshot link when the bug description fills the report limit', async () => {
    const report = vi.fn().mockResolvedValue({ queued: true });
    const snapshotLink = 'https://example.test/g/game?build=build_1&snapshot=snap_1';
    await fileBug(
      { admit: vi.fn(), report },
      { ...target, owner: false },
      { ...bug, text: 'x'.repeat(REPORT_TEXT_MAX), snapshotLink },
    );
    const sent = report.mock.calls[0]![0].text as string;
    expect(sent.length).toBeLessThanOrEqual(REPORT_TEXT_MAX);
    expect(sent).toContain(`Snapshot: ${snapshotLink}`);
  });
});
