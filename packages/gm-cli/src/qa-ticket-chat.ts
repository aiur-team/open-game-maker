import { createHash, randomUUID } from 'node:crypto';

// The `qa-ticket-chat` check (#1417): the QA creator chats with a running QA ticket through the deployed API, exactly
// as the app on a phone does. Its words and a picture must reach the ticket's aiur boundary with the bytes the thread
// shows, the worker's picture reply on that ticket must load, and the creator's verdict on it must reach the boundary.

// Two 8x8 PNGs: the creator's picture (blue) and the worker's reply (green).
const CREATOR_PNG =
  'iVBORw0KGgoAAAANSUhEUgAAAAgAAAAICAIAAABLbSncAAAAEUlEQVR4nGMwnvkfK2IYWhIAo1xywXQDudgAAAAASUVORK5CYII=';
const REPLY_PNG =
  'iVBORw0KGgoAAAANSUhEUgAAAAgAAAAICAIAAABLbSncAAAAEUlEQVR4nGNQWpWGFTEMLQkA03tMgU5sQIMAAAAASUVORK5CYII=';
const TEXT = 'QA: make the sky this blue';

export type TicketChatConfig = {
  api: string;
  internalToken: string;
  cookie: { name: string; value: string };
  run: string;
  creatorOnly?: boolean;
};
export type TicketChatStep = { name: string; ok: boolean; detail?: string; failure?: string };

class StepFailed extends Error {}

type Received = {
  kind: string;
  text?: string;
  option?: string;
  attachments?: { mime_type: string; sha256: string }[];
};

export async function ticketChat(config: TicketChatConfig, fetcher: typeof fetch = fetch): Promise<TicketChatStep[]> {
  const call = async (path: string, init: RequestInit & { internal?: boolean } = {}) => {
    const { internal, ...rest } = init;
    const headers = new Headers(rest.headers);
    if (internal) headers.set('x-ogm-internal', config.internalToken);
    else headers.set('cookie', `${config.cookie.name}=${config.cookie.value}`);
    if (typeof rest.body === 'string' && !headers.has('content-type')) headers.set('content-type', 'application/json');
    const response = await fetcher(`${config.api}${path}`, { ...rest, headers, signal: AbortSignal.timeout(30_000) });
    if (!response.ok) throw new StepFailed(`${rest.method ?? 'GET'} ${path.split('?')[0]} answered ${response.status}`);
    return response;
  };
  const json = async <T>(path: string, init: RequestInit & { internal?: boolean } = {}) =>
    (await (await call(path, init)).json()) as T;
  const steps: TicketChatStep[] = [];
  const step = async (name: string, run: () => Promise<string | undefined>) => {
    if (steps.some((item) => !item.ok)) return void steps.push({ name, ok: false, failure: 'skipped' });
    try {
      const detail = await run();
      steps.push({ name, ok: true, ...(detail ? { detail } : {}) });
    } catch (error) {
      steps.push({ name, ok: false, failure: (error as Error).message });
    }
  };
  const fixtures = `/internal/qa/ticket-chat-fixtures`;
  const report = () => json<{ received: Received[] }>(`${fixtures}/${config.run}`, { internal: true });
  let shownSha = '';
  try {
    // A run that died midway leaves its ticket behind; clear every run's before seeding this one.
    await call(fixtures, { method: 'DELETE', internal: true });
    const fixture = await json<{ gameId: string; ticket: string; decisionId: string }>(fixtures, {
      method: 'POST',
      internal: true,
      body: JSON.stringify({ run: config.run, still: REPLY_PNG }),
    });
    const chat = `/api/v1/games/${encodeURIComponent(fixture.gameId)}/tickets/${encodeURIComponent(fixture.ticket)}/conversation`;

    await step('send', async () => {
      const upload = await json<{ id: string }>(`${chat}/uploads`, {
        method: 'POST',
        headers: { 'content-type': 'image/png', 'x-file-name': 'qa-sky.png' },
        body: Buffer.from(CREATOR_PNG, 'base64'),
      });
      await call(chat, {
        method: 'POST',
        body: JSON.stringify({ id: randomUUID(), text: TEXT, attachments: [upload.id] }),
      });
      return 'text and image sent';
    });

    await step('thread', async () => {
      const thread = await json<{ messages: { text: string; pending?: boolean; images?: { url: string }[] }[] }>(chat);
      const mine = thread.messages.find((message) => message.text === TEXT);
      if (!mine) throw new StepFailed('the sent message is missing from the thread');
      if (mine.pending) throw new StepFailed('the thread shows the message as unconfirmed');
      const url = mine.images?.[0]?.url;
      if (!url) throw new StepFailed('the thread shows no image on the sent message');
      const image = Buffer.from(await (await call(sameApi(url))).arrayBuffer());
      shownSha = createHash('sha256').update(image).digest('hex');
      return `image ${image.byteLength} bytes`;
    });

    await step('delivered', async () => {
      const message = (await report()).received.find((item) => item.kind === 'message');
      if (message?.text !== TEXT) throw new StepFailed('the worker boundary never received the text');
      const file = message.attachments?.[0];
      if (message.attachments?.length !== 1 || !file?.mime_type.startsWith('image/'))
        throw new StepFailed(`the worker boundary received ${message.attachments?.length ?? 0} images, not 1`);
      if (file.sha256 !== shownSha)
        throw new StepFailed('the worker received different image bytes than the thread shows');
      return `${file.mime_type} matches the thread`;
    });

    if (config.creatorOnly) {
      await step('owner-boundary', async () => {
        const response = await fetcher(`${config.api}/api/v1/me/commands`, {
          headers: { cookie: `${config.cookie.name}=${config.cookie.value}` },
          signal: AbortSignal.timeout(30_000),
        });
        if (response.status !== 403)
          throw new StepFailed(`non-owner command feed returned ${response.status}, expected 403`);
        return 'owner-only command feed denied';
      });
      return steps;
    }
    let version = 0;
    await step('reply', async () => {
      const page = await json<{ commands: { decision_id: string; version: number; ticket: string | null }[] }>(
        // By game id: the QA game is a test game, which no person's own list names (#3005).
        `/api/v1/games/${encodeURIComponent(fixture.gameId)}/commands`,
      );
      const reply = page.commands.find((item) => item.decision_id === fixture.decisionId);
      if (!reply || reply.ticket !== fixture.ticket) throw new StepFailed("the worker's reply is not on the ticket");
      version = reply.version;
      const media = JSON.stringify(reply).match(/"((?:https?:\/\/[^"]*|\/api\/v1)?\/blobs\/sha256\/[^"]+)"/u)?.[1];
      if (!media) throw new StepFailed("the worker's reply carries no media");
      const response = await call(sameApi(media));
      const type = response.headers.get('content-type') ?? '';
      if (!type.startsWith('image/')) throw new StepFailed(`the reply's media answered ${type || 'no type'}`);
      return `${type} ${(await response.arrayBuffer()).byteLength} bytes`;
    });

    await step('verdict', async () => {
      await call(`/api/v1/games/${encodeURIComponent(fixture.gameId)}/commands/${fixture.decisionId}/answer`, {
        method: 'POST',
        body: JSON.stringify({ option_id: 'a', version }),
      });
      const answer = (await report()).received.find((item) => item.kind === 'answer');
      if (answer?.option !== 'a') throw new StepFailed('the verdict never reached the worker boundary');
      return 'option a reached the worker';
    });
  } catch (error) {
    steps.push({ name: 'setup', ok: false, failure: (error as Error).message });
  } finally {
    await call(`${fixtures}/${config.run}`, { method: 'DELETE', internal: true }).catch(() => undefined);
  }
  return steps;

  // Media links carry the public app origin; the check reads them from the API it reaches, path and signature intact.
  function sameApi(url: string): string {
    const parsed = new URL(url, 'http://app.invalid');
    return `${parsed.pathname}${parsed.search}`;
  }
}

export const TICKET_CHAT_STEPS = ['send', 'thread', 'delivered', 'reply', 'verdict'] as const;

export function ticketChatPassed(steps: TicketChatStep[], creatorOnly = false): boolean {
  const required = creatorOnly ? ['send', 'thread', 'delivered', 'owner-boundary'] : TICKET_CHAT_STEPS;
  return required.every((name) => steps.some((step) => step.name === name && step.ok));
}
