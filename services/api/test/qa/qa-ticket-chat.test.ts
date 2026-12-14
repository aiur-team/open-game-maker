import { signIn } from '../auth-helpers.js';
import { createHash, randomBytes } from 'node:crypto';

import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import type { AiurClient } from '@ogm/aiur-client';

import { createQaAiurClient, withQaAiur } from '../../src/qa/aiur.js';
import { INTERNAL_TOKEN, makeApp, makeDeps } from '../helpers.js';

async function png(color: string) {
  return sharp({ create: { width: 8, height: 8, channels: 3, background: color } })
    .png()
    .toBuffer();
}

async function qaApp() {
  const deps = makeDeps();
  const real = async (): Promise<AiurClient> => {
    throw new Error('real aiur reached');
  };
  deps.aiurClientForGame = withQaAiur(
    deps.db,
    createQaAiurClient(deps.db, () => deps.blobStore),
    real,
  );
  const { app } = await makeApp(deps);
  const internal = (path: string, init: RequestInit = {}) =>
    app.request(path, {
      ...init,
      headers: { 'content-type': 'application/json', 'x-ogm-internal': INTERNAL_TOKEN, ...init.headers },
    });
  const session = (await (
    await internal('/internal/qa/session', { method: 'POST', body: JSON.stringify({ email: 'qa@example.test' }) })
  ).json()) as { userId: string; gameId: string; cookie: { name: string; value: string } };
  const fresh = await signIn(
    app,
    () => deps.sqlite.prepare('SELECT text FROM mail_outbox ORDER BY created_at').all() as { text: string }[],
    'qa@example.test',
  );
  const cookie = fresh.session;
  const user = (path: string, init: RequestInit = {}) =>
    app.request(path.startsWith('/api/') ? path : `/api/v1/games/${session.gameId}${path}`, {
      ...init,
      headers: { cookie, ...init.headers },
    });
  return { deps, internal, user, gameId: session.gameId, userId: session.userId };
}

// The `qa-ticket-chat` check (#1417) runs this round trip on the prod QA game: a creator's words and picture must reach
// the worker's aiur boundary intact, the worker's picture reply must open in the ticket's chat, and the creator's
// verdict on it must reach the worker. Every hop is the real route a creator's phone uses.
describe('QA ticket chat (#1417)', () => {
  it('carries text and an image to the worker, opens its media reply and returns the verdict', async () => {
    const { deps, internal, user, userId } = await qaApp();
    const seeded = await internal('/internal/qa/ticket-chat-fixtures', {
      method: 'POST',
      body: JSON.stringify({ run: 'run-1', still: (await png('#2a6')).toString('base64') }),
    });
    expect(seeded.status).toBe(201);
    const { ticket, decisionId } = (await seeded.json()) as { ticket: string; decisionId: string };

    const upload = await user(`/tickets/${ticket}/conversation/uploads`, {
      method: 'POST',
      headers: { 'content-type': 'image/png', 'x-file-name': 'sky.png' },
      body: await png('#39f'),
    });
    expect(upload.status).toBe(201);
    const attachment = (await upload.json()) as { id: string };
    const sent = await user(`/tickets/${ticket}/conversation`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ id: 'msg-1', text: 'Make the sky this blue', attachments: [attachment.id] }),
    });
    expect(sent.status).toBe(200);

    // The worker gets the words and the exact stored image: what the creator sees in the thread is what it reads.
    const thread = (await (await user(`/tickets/${ticket}/conversation`)).json()) as {
      messages: { text: string; pending?: boolean; images?: { id: `sha256:${string}` }[] }[];
    };
    expect(thread.messages).toEqual([
      {
        text: 'Make the sky this blue',
        images: [expect.objectContaining({ name: 'sky.png', id: expect.any(String) })],
      },
    ]);
    const shownHash = thread.messages[0]!.images![0]!.id;
    const shown = deps.blobStore.open(shownHash);
    const chunks: Buffer[] = [];
    for await (const chunk of (await shown)!.stream) chunks.push(Buffer.from(chunk as Uint8Array));
    const report = (await (await internal('/internal/qa/ticket-chat-fixtures/run-1')).json()) as {
      received: { kind: string; text?: string; attachments?: { mime_type: string; sha256: string }[] }[];
    };
    expect(report.received).toEqual([
      expect.objectContaining({
        kind: 'message',
        text: 'Make the sky this blue',
        attachments: [
          expect.objectContaining({
            mime_type: 'image/webp',
            sha256: createHash('sha256').update(Buffer.concat(chunks)).digest('hex'),
          }),
        ],
      }),
    ]);

    // Only the instance owner can read and answer Commands; exercise both sides in this isolated instance.
    expect((await user('/api/v1/me/commands')).status).toBe(403);
    deps.config.instanceOwnerId = userId;
    // The worker's picture reply is a Command on the same ticket; the creator answers it.
    const commands = (await (await user('/api/v1/me/commands')).json()) as {
      commands: { decision_id: string; version: number; ticket: string | null }[];
    };
    const reply = commands.commands.find((item) => item.decision_id === decisionId)!;
    expect(reply.ticket).toBe(ticket);
    const verdict = await user(`/commands/${decisionId}/answer`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ option_id: 'a', version: reply.version }),
    });
    expect(verdict.status).toBe(200);
    const after = (await (await internal('/internal/qa/ticket-chat-fixtures/run-1')).json()) as {
      received: { kind: string; option?: string }[];
    };
    expect(after.received.map((item) => [item.kind, item.option])).toEqual([
      ['message', undefined],
      ['answer', 'a'],
    ]);

    await internal('/internal/qa/ticket-chat-fixtures/run-1', { method: 'DELETE' });
    expect((await user(`/tickets/${ticket}/conversation`)).status).toBe(404);
    expect((await internal('/internal/qa/ticket-chat-fixtures/run-1')).status).toBe(404);
  });

  it('refuses a ticket the QA game is not running and an upload that is not an image', async () => {
    const { internal, user } = await qaApp();
    expect((await user('/tickets/someone-else/conversation')).status).toBe(404);
    await internal('/internal/qa/ticket-chat-fixtures', {
      method: 'POST',
      body: JSON.stringify({ run: 'run-2', still: (await png('#000')).toString('base64') }),
    });
    const text = await user('/tickets/run-2-chat/conversation/uploads', {
      method: 'POST',
      headers: { 'content-type': 'text/plain' },
      body: 'not a picture',
    });
    expect(text.status).toBe(415);
    // aiur reads at most 8 MB per request and the files travel as base64: a message over that is refused up front,
    // before it is stored as a pending message whose retry could never succeed.
    // Noise does not compress: each 1200px picture stays about 1.2 MB as webp, so six pass 7.5 MB once base64-encoded.
    const noisy = await sharp(randomBytes(1200 * 1200 * 3), { raw: { width: 1200, height: 1200, channels: 3 } })
      .png()
      .toBuffer();
    const ids: string[] = [];
    for (let i = 0; i < 6; i += 1) {
      const upload = await user('/tickets/run-2-chat/conversation/uploads', {
        method: 'POST',
        headers: { 'content-type': 'image/png' },
        body: noisy,
      });
      ids.push(((await upload.json()) as { id: string }).id);
    }
    const tooBig = await user('/tickets/run-2-chat/conversation', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ id: 'msg-big', text: 'six photos', attachments: ids }),
    });
    expect(tooBig.status).toBe(413);
    expect(
      ((await (await user('/tickets/run-2-chat/conversation')).json()) as { messages: unknown[] }).messages,
    ).toEqual([]);
    // A message with neither words nor a picture is not a message.
    const empty = await user('/tickets/run-2-chat/conversation', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ id: 'msg-2', text: ' ', attachments: [] }),
    });
    expect(empty.status).toBe(400);
  });
});
