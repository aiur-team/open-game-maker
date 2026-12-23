import type { IncomingMessage, ServerResponse } from 'node:http';

export type Serve = (request: IncomingMessage, response: ServerResponse) => Promise<void>;

export const sha = 'a'.repeat(40);
const json = `{ 'content-type': 'application/json', 'x-ogm-web-build': '${sha}' }`;
const style = `<meta name="viewport" content="width=device-width, initial-scale=1"><style>
  textarea, button, [role=log] { display: block; min-height: 44px; font-size: 16px; touch-action: manipulation; }
</style>`;
const composer = '<aiur-composer><textarea></textarea><button>Send</button></aiur-composer>';
const line = `function line(name, text, role) {
  const row = document.createElement('div');
  row.className = name;
  if (role) row.setAttribute('role', role);
  row.append(...text.split('\\n').map((textContent) => Object.assign(document.createElement('p'), { textContent })));
  document.querySelector('[role=log]').append(row);
  return row;
}`;

/**
 * The editor chat: when its request is cut, the turn stays on screen and polls if the API has the question. Like the
 * app, it waits for a read already on its way instead of starting another.
 */
export const editorPage = (callsItLost: boolean) => `<!doctype html>${style}
  <button aria-controls="edit-chat">Chat</button>
  <section id="edit-chat"><div role="log"></div>${composer}</section>
  <script>
    ${line}
    const path = '/api/v1/games/g_qa/conversation/messages?branch=main';
    line('ogm-message-self', 'An older question');
    line('ogm-message-agent', 'Message not confirmed.', 'alert');
    const show = ({ prompt, reply }) => { line('ogm-message-self', prompt); if (reply) line('ogm-message-agent', reply); };
    let reading;
    const read = () => (reading ??= fetch(path).then((response) => response.json()).finally(() => (reading = undefined)));
    void read().then((turn) => turn && show(turn));
    document.querySelector('aiur-composer button').onclick = async () => {
      const prompt = document.querySelector('textarea').value;
      const mine = line('ogm-message-self', prompt);
      const sent = await fetch(path, { method: 'POST', headers: ${json}, body: JSON.stringify({ message: prompt }) });
      if (sent.ok) return line('ogm-message-agent', (await sent.json()).reply);
      const lost = (${callsItLost} || (await read())?.prompt !== prompt)
        && line('ogm-message-agent', 'Message not confirmed.', 'alert');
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
export const talkPage = (keeps: boolean) => `<!doctype html>${style}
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
export const slowFade = `section { opacity: 0; } .faded-in section { opacity: 1; }</style><script>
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

/** Activity: a finished and an unfinished task with the same title. Only the second one opens a chat, in its window. */
export const activityPage = `<!doctype html>${style}
  <section aria-label="Next"><button><b>Light the trail</b></button></section>
  <section aria-label="Done today"><button><b>Light the trail</b></button></section>
  <div class="ticket-conversation-dialog"><section class="build-chat-chat" hidden><div role="log"></div>${composer}</section></div>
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
const design = (said: string) => {
  const name = /calling this game (QA-[a-f0-9-]+)/u.exec(said)?.[1] ?? 'it';
  return `It is ${name}.\nWhat will ${name} play like?`;
};

/**
 * Answers `answerMs` after it has stored the question, whether or not the caller is still connected. A busy one takes
 * `busyMs` to store it, and a read from before that ends a second later.
 */
export function editorApi(page: string, answerMs: number, busyMs = 0) {
  let turn: { prompt: string; reply?: string } | null = null;
  let store!: () => void;
  const storing = new Promise<void>((resolve) => (store = resolve));
  const seen = { cut: 0 };
  const serve = async (request: IncomingMessage, response: ServerResponse) => {
    if (request.url === '/g/g_qa?mode=edit') return void response.setHeader('content-type', 'text/html').end(page);
    if (request.url !== '/api/v1/games/g_qa/conversation/messages?branch=main')
      return void response.writeHead(404).end();
    if (request.method === 'POST') {
      const asked: { prompt: string; reply?: string } = { prompt: (await readJson(request)).message! };
      await new Promise((resolve) => setTimeout(resolve, busyMs));
      turn = asked;
      store();
      response.on('close', () => (seen.cut += Number(!response.writableFinished)));
      await new Promise((resolve) => setTimeout(resolve, answerMs));
      asked.reply = answer(asked.prompt);
    } else if (!turn && busyMs) {
      await storing.then(() => new Promise((resolve) => setTimeout(resolve, 1_000)));
      return void response.setHeader('content-type', 'application/json').end('null');
    }
    response.setHeader('content-type', 'application/json').end(JSON.stringify(turn));
  };
  return { serve, seen, stored: (question: string) => turn?.prompt === question };
}

export function talkApi(page: string) {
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
