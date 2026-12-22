import { mkdtempSync } from 'node:fs';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { encodeMp4, hasFfmpeg, launchWebkit } from '@ogm/gm-verify';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { chatE2e } from '../src/qa-chat-e2e.js';
import type { ChatTarget } from '../src/qa-chat-surfaces.js';

const sha = 'a'.repeat(40);
const json = `{ 'content-type': 'application/json', 'x-ogm-web-build': '${sha}' }`;
const style = `<meta name="viewport" content="width=device-width, initial-scale=1"><style>
  textarea, button, [role=log] { display: block; min-height: 44px; font-size: 16px; touch-action: manipulation; }
</style>`;
const composer = '<aiur-composer><textarea></textarea><button>Send</button></aiur-composer>';
const line = `function line(name, text, role) {
  const row = document.createElement('div');
  row.className = name;
  if (role) row.setAttribute('role', role);
  row.append(Object.assign(document.createElement('p'), { textContent: text }));
  document.querySelector('[role=log]').append(row);
  return row;
}`;

/** The editor chat: the turn stays on screen and polls when its request is cut. */
const editorPage = (callsItLost: boolean) => `<!doctype html>${style}
  <button aria-controls="edit-chat">Chat</button>
  <section id="edit-chat"><div role="log"></div>${composer}</section>
  <script>
    ${line}
    const path = '/api/v1/games/g_qa/conversation/messages?branch=main';
    line('ogm-message-self', 'An older question');
    line('ogm-message-agent', 'Message not confirmed.', 'alert');
    const show = ({ prompt, reply }) => { line('ogm-message-self', prompt); if (reply) line('ogm-message-agent', reply); };
    const read = () => fetch(path).then((response) => response.json());
    void read().then((turn) => turn && show(turn));
    document.querySelector('aiur-composer button').onclick = async () => {
      const prompt = document.querySelector('textarea').value;
      const mine = line('ogm-message-self', prompt);
      const sent = await fetch(path, { method: 'POST', headers: ${json}, body: JSON.stringify({ message: prompt }) });
      if (sent.ok) return line('ogm-message-agent', (await sent.json()).reply);
      const lost = ${callsItLost} && line('ogm-message-agent', 'Message not confirmed.', 'alert');
      for (;;) {
        const turn = await read();
        if (turn?.reply) return lost && lost.remove(), mine.after(line('ogm-message-agent', turn.reply));
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
    };
  </script>`;

/** A job's own thread: a stream to read and a place to send. */
const thread = `
  const chatOf = (job) => '/api/v1/jobs/' + encodeURIComponent(job) + '/chat';
  const read = (job) => new EventSource(chatOf(job) + '?since=0').addEventListener('message', (event) => {
    const { actor, text } = JSON.parse(event.data);
    line(actor === 'agent' ? 'ogm-message-agent' : 'ogm-message-self', text);
  });
  const send = (job) => fetch(chatOf(job), {
    method: 'POST', headers: ${json}, body: JSON.stringify({ text: document.querySelector('textarea').value })
  });`;

/** New Game Talk: a draft, a greeting and a stream. `keeps` remembers the draft for this tab, as the wizard must. */
const talkPage = (keeps: boolean) => `<!doctype html>${style}
  <section aria-label="Scope conversation"><div role="log"></div>${composer}</section>
  <script>
    ${line}${thread}
    let job;
    void (async () => {
      job = ${keeps} && sessionStorage.getItem('draft');
      if (!job) {
        const opened = await fetch('/api/v1/game-drafts', { method: 'POST', headers: ${json}, body: '{"choices":{}}' });
        job = 'draft:' + (await opened.json()).draftId;
        sessionStorage.setItem('draft', job);
      }
      read(job);
    })();
    document.querySelector('aiur-composer button').onclick = () => send(job);
  </script>`;

/** The browser draws a frame every six seconds, and the chat has faded in by the second one. */
const slowFade = `section { opacity: 0; } .faded-in section { opacity: 1; }</style><script>
  const draw = window.requestAnimationFrame;
  const now = performance.now.bind(performance);
  let drawn = 0;
  performance.now = () => now() + drawn * 6_000;
  window.requestAnimationFrame = (callback) => draw((at) => {
    drawn += 1;
    document.documentElement.classList.toggle('faded-in', drawn > 1);
    callback(at);
  });
</script><style>`;

/** Activity: the cards of a finished and an unfinished task with the same title. Only the second one opens a chat. */
const activityPage = `<!doctype html>${style}
  <section aria-label="Next"><button><b>Light the trail</b></button></section>
  <section aria-label="Done today"><button><b>Light the trail</b></button></section>
  <div class="job-conversation-models"><section class="build-chat-chat" hidden><div role="log"></div>${composer}</section></div>
  <script>
    ${line}${thread}
    document.querySelector('[aria-label=Next] button').onclick = () => {
      document.querySelector('.build-chat-chat').hidden = false;
      read('j_1');
    };
    document.querySelector('aiur-composer button').onclick = () => send('j_1');
  </script>`;

async function readJson(request: IncomingMessage) {
  let body = '';
  for await (const chunk of request.setEncoding('utf8')) body += chunk;
  return JSON.parse(body) as Record<string, string>;
}
const answer = (prompt: string) => `Yes. ${prompt.match(/QA-[a-f0-9-]+/u)![0]}`;
/** Like the real New Game designer: it turns back to the game when asked for a code, but knows what the game is called. */
const design = (said: string) => `What will ${/calling this game (QA-[a-f0-9-]+)/u.exec(said)?.[1] ?? 'it'} play like?`;

/** Answers `answerMs` after the question arrives, whether or not the caller is still connected. */
function editorApi(page: string, answerMs: number) {
  let turn: { prompt: string; reply?: string } | null = null;
  const seen = { cut: 0 };
  const serve = async (request: IncomingMessage, response: ServerResponse) => {
    if (request.url === '/g/g_qa?mode=edit') return void response.setHeader('content-type', 'text/html').end(page);
    if (request.url !== '/api/v1/games/g_qa/conversation/messages?branch=main')
      return void response.writeHead(404).end();
    if (request.method === 'POST') {
      const asked: { prompt: string; reply?: string } = { prompt: (await readJson(request)).message! };
      turn = asked;
      response.on('close', () => (seen.cut += Number(!response.writableFinished)));
      await new Promise((resolve) => setTimeout(resolve, answerMs));
      asked.reply = answer(asked.prompt);
    }
    response.setHeader('content-type', 'application/json').end(JSON.stringify(turn));
  };
  return { serve, seen };
}

function talkApi(page: string) {
  const drafts = new Map<string, { actor: string; text: string }[]>();
  const streams = new Set<() => void>();
  const serve = async (request: IncomingMessage, response: ServerResponse) => {
    const url = new URL(request.url!, 'http://fixture');
    if (['/new', '/all/activity'].includes(url.pathname))
      return void response.setHeader('content-type', 'text/html').end(page);
    if (url.pathname === '/api/v1/game-drafts') {
      const draftId = `d_${drafts.size + 1}`;
      drafts.set(`draft:${draftId}`, [{ actor: 'agent', text: 'What shall we make?' }]);
      return void response.writeHead(201, { 'content-type': 'application/json' }).end(JSON.stringify({ draftId }));
    }
    const job = /^\/api\/v1\/jobs\/([^/]+)\/chat$/u.exec(decodeURIComponent(url.pathname))?.[1] ?? '';
    const messages = drafts.get(job);
    if (!messages) return void response.writeHead(404).end();
    if (request.method === 'POST') {
      const text = (await readJson(request)).text!;
      const reply = job.startsWith('draft:') ? design(text) : answer(text);
      messages.push({ actor: 'creator', text }, { actor: 'agent', text: reply });
      for (const push of streams) push();
      return void response.writeHead(202, { 'content-type': 'application/json' }).end('{}');
    }
    let sent = 0;
    const push = () => {
      for (; sent < messages.length; sent++) response.write(`data: ${JSON.stringify(messages[sent])}\n\n`);
    };
    response.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store' });
    streams.add(push);
    response.on('close', () => streams.delete(push));
    push();
  };
  return { serve, drafts };
}

describe.skipIf(!hasFfmpeg())('slow answers and New Game Talk (ffmpeg required for MP4 evidence)', () => {
  let browser: Awaited<ReturnType<typeof launchWebkit>>;
  beforeAll(async () => {
    browser = await launchWebkit();
  }, 60_000);
  afterAll(async () => {
    await browser?.close();
  });

  async function check(
    target: ChatTarget,
    serve: (request: IncomingMessage, response: ServerResponse) => Promise<void>,
    config: Partial<Parameters<typeof chatE2e>[1]>,
  ) {
    const server = createServer((request, response) => void serve(request, response));
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    try {
      return await chatE2e(browser, {
        origin: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
        sha,
        target,
        cookie: { name: 'session', value: 'fixture-cookie' },
        out: mkdtempSync(join(tmpdir(), 'chat-slow-talk-')),
        snapshot: async () => ({ jobs: [], tickets: [] }),
        checkDeployment: async () => {},
        encode: encodeMp4,
        ...config,
      });
    } finally {
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
    }
  }
  const editor = { surface: 'editor', gameId: 'g_qa' } as const;
  const talk = { surface: 'new-game' } as const;

  it('gets the answer that finishes after the proxy cuts the request', async () => {
    const { serve, seen } = editorApi(editorPage(false), 1_800);
    const result = await check(editor, serve, { proxyLimitMs: 2_000 });
    expect(result).toMatchObject({ ok: true, cutAtMs: 2_000, failures: [] });
    expect(result.replyMs).toBeGreaterThan(2_000);
    expect(seen.cut).toBe(1);
  });

  it('cuts a send even if the answer beats the proxy limit', async () => {
    const { serve } = editorApi(editorPage(false), 0);
    const result = await check(editor, serve, { proxyLimitMs: 2_000 });
    expect(result.ok).toBe(true);
    expect(result.replyMs).toBeGreaterThan(2_000);
  });

  it('fails an app that calls the message lost while the agent is still answering', async () => {
    const { serve } = editorApi(editorPage(true), 1_800);
    const result = await check(editor, serve, { proxyLimitMs: 2_000 });
    expect(result.failures).toEqual(['the app called the message lost while the agent was still answering']);
  });

  it('keeps New Game Talk on one draft through a refresh, then closes the draft', async () => {
    const { serve, drafts } = talkApi(talkPage(true));
    const closeDraft = vi.fn(async () => {});
    const result = await check(talk, serve, { closeDraft });
    expect(result).toMatchObject({ ok: true, surface: 'new-game', failures: [] });
    expect([...drafts.keys()]).toEqual(['draft:d_1']);
    expect(closeDraft).toHaveBeenCalledExactlyOnceWith('d_1');
  });

  it.each([
    ['fails', 'leaves the reply below its last visible line', '[role=log] { height: 60px; overflow: auto; }'],
    ['fails', 'never fades in', 'section { opacity: 0; }'],
    ['waits for', 'fades in while frames come slowly', slowFade],
  ])('%s a thread that %s', async (verdict, _, css) => {
    const { serve } = talkApi(talkPage(true).replace('</style>', `${css}</style>`));
    const result = await check(talk, serve, { closeDraft: async () => {} });
    expect(result.failures).toEqual(verdict === 'fails' ? ['the reply cannot be seen in the thread'] : []);
  });

  it('gets an answer in the chat of a task that is not finished, before and after a refresh', async () => {
    const { serve, drafts } = talkApi(activityPage);
    drafts.set('j_1', [{ actor: 'creator', text: 'An older question nobody answered' }]);
    const target = { surface: 'ticket', gameId: 'g_qa', openJob: { id: 'j_1', title: 'Light the trail' } } as const;
    const result = await check(target, serve, {});
    expect(result).toMatchObject({ ok: true, openJobId: 'j_1', failures: [] });
    expect(drafts.get('j_1')).toHaveLength(3);
  });

  it('fails New Game Talk when a refresh starts a new conversation', async () => {
    const { serve, drafts } = talkApi(talkPage(false));
    const closeDraft = vi.fn(async () => {});
    const result = await check(talk, serve, { closeDraft, historyTimeoutMs: 1_000 });
    expect(result.failures).toEqual([
      'the refreshed page did not read the thread',
      'browser requests blocked: POST /api/v1/game-drafts',
    ]);
    expect([...drafts.keys()]).toEqual(['draft:d_1']);
    expect(closeDraft).toHaveBeenCalledExactlyOnceWith('d_1');
  });
});
