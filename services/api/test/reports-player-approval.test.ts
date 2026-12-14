import { schema } from '@ogm/db';
import type { GameCommand } from '@ogm/contracts';
import { eq } from 'drizzle-orm';
import { describe, expect, it, vi } from 'vitest';
import sharp from 'sharp';

import { asUser, INTERNAL_TOKEN } from './helpers.js';
import { BUILD_HASH, crash, ids, reportsApp } from './reports-helpers.js';
import { webpSize } from '../src/reports/approval.js';
import { deliverReportCaptures, recoverReportCaptures } from '../src/reports/capture-delivery.js';
import { chatJob, jobTable, type FakeAiur } from './build-chat/setup.js';
import { getChatRuntime } from '../src/build-chat/routes.js';
import { markMirror } from '../src/build-chat/store.js';

// A 640x360 VP8X header: enough for the card to size the screenshot, and accepted by the report contract.
function webp(): string {
  const bytes = Buffer.alloc(30);
  bytes.write('RIFF', 0, 'ascii');
  bytes.writeUInt32LE(22, 4);
  bytes.write('WEBPVP8X', 8, 'ascii');
  bytes.writeUInt32LE(10, 16);
  bytes.writeUIntLE(639, 24, 3);
  bytes.writeUIntLE(359, 27, 3);
  return `data:image/webp;base64,${bytes.toString('base64')}`;
}

// "Too slow" is an editor hint: the route the repair worker claims from, so it would reach an agent without the gate.
const hint = { gameId: ids.game, buildHash: BUILD_HASH, text: 'The jump is too slow', screenshot: webp() };

type Card = GameCommand;

async function setup(input: Parameters<typeof reportsApp>[0] = {}) {
  const env = await reportsApp(input);
  const { app, deps, post } = env;
  const fileWithBundle = async (body: unknown = hint, user = ids.player) => {
    const { reportId } = (await (await post(body, user)).json()) as { reportId: string };
    const upload = await app.request(`/api/v1/reports/${reportId}/bundle`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...asUser(user) },
      body: JSON.stringify({ seed: 7, actions: [{}] }),
    });
    expect(upload.status).toBe(201);
    return reportId;
  };
  const claim = async () => {
    const response = await app.request('/api/v1/reports/triage/claim', {
      method: 'POST',
      headers: {
        authorization: `Bearer ${INTERNAL_TOKEN}`,
        'content-type': 'application/json',
        'x-ogm-service': 'repair',
      },
      body: JSON.stringify({ now: '2026-11-01T18:00:00.000Z', staleBefore: '2026-11-01T17:50:00.000Z' }),
    });
    expect(response.status).toBe(200);
    return (await response.json()) as { report?: null; reportId?: string };
  };
  const cards = async (user = ids.owner) => {
    const response = await app.request(`/api/v1/games/${ids.game}/commands`, { headers: asUser(user) });
    return response.status === 200 ? ((await response.json()) as { commands: Card[] }).commands : response.status;
  };
  const answer = (decisionId: string, body: unknown, user = ids.owner) =>
    app.request(`/api/v1/games/${ids.game}/commands/${encodeURIComponent(decisionId)}/answer`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...asUser(user) },
      body: JSON.stringify({ version: 1, ...(body as object) }),
    });
  const report = (id: string) => deps.db.select().from(schema.reports).where(eq(schema.reports.id, id)).get()!;
  const jobs = () => deps.db.select().from(schema.jobs).all();
  return { ...env, fileWithBundle, claim, cards, answer, report, jobs };
}

describe('player report approval', () => {
  it('records a player crash without admitting a repair job', async () => {
    const { deps, post } = await reportsApp();
    const response = await post({ ...crash(), text: 'The door is stuck' });
    expect(response.status).toBe(201);
    const report = (await response.json()) as { reportId: string; jobId?: string };
    expect(deps.db.select().from(schema.reports).all()).toEqual([
      expect.objectContaining({
        id: report.reportId,
        reporterId: ids.player,
        approval: 'pending',
        reporterType: 'player',
      }),
    ]);
    expect(report.jobId).toBeUndefined();
    expect(deps.db.select().from(schema.jobs).all()).toHaveLength(0);
  });

  it('keeps a player report with a bundle from the repair worker until the owner approves it', async () => {
    const { fileWithBundle, claim } = await setup();
    await fileWithBundle();
    expect(await claim()).toEqual({ report: null });
  });

  it('still hands an owner report to the repair worker with no approval step', async () => {
    const { fileWithBundle, claim, report, cards } = await setup();
    const reportId = await fileWithBundle(hint, ids.owner);
    expect(report(reportId).approval).toBeNull();
    expect((await claim()).reportId).toBe(reportId);
    expect(await cards()).toEqual([]);
  });

  it('shows the owner, and only the owner, a card with the report, screenshot, build and reporter type', async () => {
    const { fileWithBundle, cards, app } = await setup();
    const reportId = await fileWithBundle();
    const [card, ...rest] = (await cards()) as Card[];
    expect(rest).toEqual([]);
    expect(card).toMatchObject({ decision_id: `report:${reportId}`, ticket: null });
    expect(card!.question).toBe('The jump is too slow');
    expect(card!.report).toMatchObject({ reporter: { role: 'player' }, text: 'The jump is too slow' });
    expect(card!.report!.diagnostics).toContainEqual({ key: 'build', value: BUILD_HASH });
    expect(card!.options.map((option) => option.id)).toEqual(['approve', 'decline', 'needs_info']);
    expect(card!.options[0]!.media).toMatchObject({ width: 640, height: 360 });
    expect(card!.report!.screenshot).toMatchObject({ width: 640, height: 360 });
    const screenshot = await app.request(new URL(card!.report!.screenshot!.url).pathname, {
      headers: asUser(ids.owner),
    });
    expect(screenshot.status).toBe(200);
    for (const user of [ids.player, ids.admin]) {
      const theirCards = await cards(user);
      expect(Array.isArray(theirCards) ? theirCards : []).toEqual([]);
    }
    const theirs = await app.request(new URL(card!.report!.screenshot!.url).pathname, { headers: asUser(ids.player) });
    expect(theirs.status).toBe(403);
  });

  it('delivers recent player captures to the repair chat only after approval', async () => {
    const { fileWithBundle, answer, deps } = await setup();
    const bytes = await sharp({ create: { width: 390, height: 844, channels: 3, background: '#345678' } })
      .webp()
      .toBuffer();
    const image = `data:image/webp;base64,${bytes.toString('base64')}`;
    const captures = ['Now', '−5 s', '−10 s'].map((label) => ({ label, image }));
    const reportId = await fileWithBundle({ ...hint, captures });
    expect(deps.db.select().from(schema.buildChatAttachments).all()).toHaveLength(0);
    const response = await answer(`report:${reportId}`, { option_id: 'approve' });
    expect(response.status).toBe(200);
    const { job_id: jobId } = (await response.json()) as { job_id: string };
    await vi.waitFor(
      () => {
        const attachments = deps.db.select().from(schema.buildChatAttachments).all();
        expect(attachments).toHaveLength(3);
        expect(attachments.every((attachment) => attachment.jobId === jobId && attachment.messageId !== null)).toBe(
          true,
        );
      },
      { timeout: 30000 },
    );
    await expect(deliverReportCaptures(deps, reportId)).rejects.toThrow('report_capture_mirror_pending');
    const mirror = vi.spyOn(getChatRuntime(deps).mirror, 'mirror').mockImplementation(async (id) => {
      markMirror(deps.sqlite, id, 'sent');
    });
    await expect(deliverReportCaptures(deps, reportId)).resolves.toBeUndefined();
    expect(deps.db.select().from(schema.buildChatAttachments).all()).toHaveLength(3);
    mirror.mockRestore();
  });

  it('delivers valid captures even if another image is unreadable', async () => {
    const { fileWithBundle, answer, deps } = await setup();
    const bytes = await sharp({ create: { width: 16, height: 16, channels: 3, background: '#345678' } })
      .webp()
      .toBuffer();
    const image = `data:image/webp;base64,${bytes.toString('base64')}`;
    const reportId = await fileWithBundle({
      ...hint,
      captures: [
        { label: 'Now', image: 'data:image/webp;base64,YWJj' },
        { label: '−5 s', image },
      ],
    });
    expect((await answer(`report:${reportId}`, { option_id: 'approve' })).status).toBe(200);
    await vi.waitFor(
      () => {
        expect(deps.db.select().from(schema.buildChatAttachments).all()).toHaveLength(1);
        expect(deps.db.select().from(schema.buildChatMessages).all()).toEqual(
          expect.arrayContaining([expect.objectContaining({ text: 'Some recent game screenshots could not be read' })]),
        );
      },
      { timeout: 30000 },
    );
  });

  it('does not deliver images larger than an SDK capture', async () => {
    const { fileWithBundle, answer, deps } = await setup();
    const oversize = await sharp({ create: { width: 3073, height: 91, channels: 3, background: '#345678' } })
      .webp()
      .toBuffer();
    const valid = await sharp({ create: { width: 16, height: 16, channels: 3, background: '#345678' } })
      .webp()
      .toBuffer();
    const reportId = await fileWithBundle({
      ...hint,
      captures: [
        { label: 'Now', image: `data:image/webp;base64,${oversize.toString('base64')}` },
        { label: '−5 s', image: `data:image/webp;base64,${valid.toString('base64')}` },
      ],
    });
    expect((await answer(`report:${reportId}`, { option_id: 'approve' })).status).toBe(200);
    await vi.waitFor(
      () => {
        expect(deps.db.select().from(schema.buildChatAttachments).all()).toHaveLength(1);
        expect(deps.db.select().from(schema.buildChatMessages).all()).toEqual(
          expect.arrayContaining([expect.objectContaining({ text: 'Some recent game screenshots could not be read' })]),
        );
      },
      { timeout: 30000 },
    );
  });

  it('retries delivery when a daemon client appears without a job event', async () => {
    const { fileWithBundle, answer, deps } = await setup();
    const bytes = await sharp({ create: { width: 16, height: 16, channels: 3, background: '#345678' } })
      .webp()
      .toBuffer();
    const captures = [{ label: 'Now', image: `data:image/webp;base64,${bytes.toString('base64')}` }];
    const reportId = await fileWithBundle({ ...hint, captures });
    const response = await answer(`report:${reportId}`, { option_id: 'approve' });
    const { job_id: jobId } = (await response.json()) as { job_id: string };
    await vi.waitFor(
      () => expect(deps.lines.some((line) => line.event === 'report-capture-delivery-failed')).toBe(true),
      { timeout: 30000 },
    );
    expect(deps.db.select().from(schema.buildChatAttachments).all()).toHaveLength(1);
    const message = vi.fn().mockResolvedValue({ request_id: 'r1' });
    deps.registry.chatJobs = jobTable(chatJob({ jobId, gameId: ids.game, ownerId: ids.owner })).directory;
    deps.registry.aiurClientFor = () => ({ message, progress: vi.fn() }) as unknown as FakeAiur;
    await vi.waitFor(() => expect(message).toHaveBeenCalledOnce(), { timeout: 100000, interval: 500 });
    expect(message.mock.calls[0]?.[4]).toHaveLength(1);
  }, 150000);

  it('recovers approved captures when delivery was interrupted before message creation', async () => {
    const { post, deps } = await setup();
    const bytes = await sharp({ create: { width: 16, height: 16, channels: 3, background: '#345678' } })
      .webp()
      .toBuffer();
    const captures = [{ label: 'Now', image: `data:image/webp;base64,${bytes.toString('base64')}` }];
    const { reportId } = (await (await post({ ...hint, captures }, ids.player)).json()) as { reportId: string };
    deps.db
      .update(schema.reports)
      .set({ approval: 'approved', jobId: 'j_recovery' })
      .where(eq(schema.reports.id, reportId))
      .run();
    expect(deps.db.select().from(schema.buildChatAttachments).all()).toHaveLength(0);
    recoverReportCaptures(deps);
    await vi.waitFor(() => expect(deps.db.select().from(schema.buildChatAttachments).all()).toHaveLength(1), {
      timeout: 30000,
    });
    recoverReportCaptures(deps);
    expect(deps.db.select().from(schema.buildChatAttachments).all()).toHaveLength(1);
  });

  it('starts the repair agent when the owner approves, and not before', async () => {
    const { fileWithBundle, claim, answer, report, jobs, cards } = await setup();
    const reportId = await fileWithBundle();
    expect(jobs()).toHaveLength(0);
    const response = await answer(`report:${reportId}`, {
      option_id: 'approve',
      review: { likes: ['approve'], dislikes: [] },
    });
    expect(response.status).toBe(200);
    const [job] = jobs();
    expect(job).toMatchObject({ kind: 'repair', gameId: ids.game });
    expect(report(reportId)).toMatchObject({ approval: 'approved', route: 'game_repair', jobId: job!.id });
    expect((await claim()).reportId).toBe(reportId);
    expect(await cards()).toEqual([]);
    expect((await answer(`report:${reportId}`, { option_id: 'approve' })).status).toBe(409);
  });

  it.each([
    ['decline', { option_id: 'decline', review: { likes: ['decline'], dislikes: [] } }, 'declined'],
    ['needs info', { option_id: 'needs_info', review: { likes: ['needs_info'], dislikes: [] } }, 'needs_info'],
    // Disliking every card sends the deck's fallback option id ("approve"); it must not count as approval.
    [
      'nothing liked',
      { option_id: 'approve', review: { likes: [], dislikes: [{ option_id: 'approve' }, { option_id: 'decline' }] } },
      'needs_info',
    ],
  ])('keeps the report from every agent on %s', async (_name, body, approval) => {
    const { fileWithBundle, claim, answer, report, jobs } = await setup();
    const reportId = await fileWithBundle();
    expect((await answer(`report:${reportId}`, body)).status).toBe(200);
    expect(report(reportId).approval).toBe(approval);
    expect(jobs()).toHaveLength(0);
    expect(await claim()).toEqual({ report: null });
  });

  // Approve marks the report approved before the repair admission returns; the worker must not claim it in that gap.
  it('keeps an approved report from the repair worker until its repair job exists', async () => {
    const { fileWithBundle, claim, deps } = await setup();
    const reportId = await fileWithBundle();
    deps.db
      .update(schema.reports)
      .set({ approval: 'approved', route: 'game_repair' })
      .where(eq(schema.reports.id, reportId))
      .run();
    expect(await claim()).toEqual({ report: null });
  });

  // The game's owner cannot fix the platform, so a platform crash goes to the platform queue with no owner card.
  it('sends a player platform crash to the platform queue without an owner card', async () => {
    const { post, report, cards, jobs } = await setup();
    const response = await post(crash(ids.game, '@ogm/host/runtime.js'));
    const { reportId } = (await response.json()) as { reportId: string };
    expect(report(reportId)).toMatchObject({ route: 'platform', approval: null, reporterType: null });
    expect(await cards()).toEqual([]);
    expect(jobs()).toHaveLength(0);
  });

  // An approval that admits no repair (no budget left) must not be lost: the card stays for the owner to retry.
  it('keeps the card pending when approval admits no repair job', async () => {
    const { fileWithBundle, claim, answer, report, jobs, cards } = await setup({ ownerDaily: 0 });
    const reportId = await fileWithBundle();
    const response = await answer(`report:${reportId}`, { option_id: 'approve' });
    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ error: 'repair_not_admitted', details: { pendingBudget: true } });
    expect(report(reportId)).toMatchObject({ approval: 'pending', route: 'editor_hint', jobId: null });
    expect(jobs()).toHaveLength(0);
    expect(await claim()).toEqual({ report: null });
    expect(((await cards()) as Card[]).map((card) => card.decision_id)).toEqual([`report:${reportId}`]);
  });

  // A report with no screenshot has no card media; it must still reach the owner's inbox when voice is configured,
  // where text-only cards are otherwise held back for a voice session.
  it('lists a report without a screenshot as a text card in the owner inbox', async () => {
    const { fileWithBundle, app, deps } = await setup();
    deps.config.voiceTokenSecret = 'local-test-voice-secret-0123456789';
    deps.config.voiceWsUrl = 'wss://voice.example.test/ws';
    const reportId = await fileWithBundle({ ...hint, screenshot: undefined });
    const response = await app.request('/api/v1/me/commands', { headers: asUser(ids.owner) });
    expect(response.status).toBe(200);
    const { commands } = (await response.json()) as { commands: (Card & { text_only?: boolean })[] };
    expect(commands).toEqual([expect.objectContaining({ decision_id: `report:${reportId}`, text_only: true })]);
  });

  it('refuses an approval from anyone but the owner', async () => {
    const { fileWithBundle, answer, jobs, report } = await setup();
    const reportId = await fileWithBundle();
    const response = await answer(`report:${reportId}`, { option_id: 'approve' }, ids.player);
    expect(response.status).toBe(403);
    expect(report(reportId).approval).toBe('pending');
    expect(jobs()).toHaveLength(0);
  });
});

it('reads WebP dimensions from a VP8X header', () => {
  expect(webpSize(Buffer.from(webp().split(',')[1]!, 'base64'))).toEqual({ width: 640, height: 360 });
  expect(webpSize(Buffer.from('not a webp image at all, padded out'))).toBeUndefined();
});
