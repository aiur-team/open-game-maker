import { mkdtempSync, readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { encodeMp4, hasFfmpeg, launchWebkit } from '@ogm/gm-verify';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { chatE2e } from '../src/qa-chat-e2e.js';
import type { ChatTarget } from '../src/qa-chat-surfaces.js';

const sha = 'a'.repeat(40);
const editorSetup = ['/api/v1/artifacts/frame-bindings', '/api/v1/analytics/events'];
const surfaces = [
  {
    target: { surface: 'editor', gameId: 'g_qa' },
    page: '/g/g_qa?mode=edit',
    send: '/api/v1/games/g_qa/conversation/messages?branch=main',
    key: 'message',
    button: '<button aria-controls="edit-chat">Chat</button>',
    chat: 'id="edit-chat" hidden',
  },
  {
    target: { surface: 'executor' },
    page: '/all',
    send: '/api/v1/me/executor/thread/messages',
    key: 'text',
    button: '<div class="executor-chat-bar"><button>Open the Executor chat</button></div>',
    chat: 'role="dialog" aria-label="Executor" hidden',
  },
  {
    target: { surface: 'ticket', gameId: 'g_qa', ticket: '42' },
    page: '/all/activity?ticket=g_qa%2342',
    send: '/api/v1/games/g_qa/tickets/42/conversation',
    key: 'text',
    button: '',
    chat: 'role="dialog" class="ticket-conversation-dialog"',
  },
  {
    target: { surface: 'game', gameId: 'g_qa' },
    page: '/g/g_qa?mode=play',
    send: '/api/v1/games/g_qa/conversation/messages?branch=main',
    key: 'message',
    button: '<button id="menu">Menu</button><button id="ask" hidden>Ask for a change</button>',
    chat: 'class="build-chat-chat" hidden',
  },
  {
    target: {
      surface: 'ticket',
      gameId: 'g_qa',
      terminalJob: { id: 'j_failed', branchId: 'old', title: 'Failed task' },
    },
    page: '/all/activity?game=g_qa',
    send: '/api/v1/games/g_qa/conversation/messages?branch=old&job=j_failed',
    key: 'message',
    button: '<section aria-label="Completed"><button><span>Failed task</span> Failed</button></section>',
    chat: 'class="build-chat-chat" hidden',
  },
] satisfies { target: ChatTarget; page: string; send: string; key: string; button: string; chat: string }[];

type Surface = (typeof surfaces)[number];

function fixtureHtml(
  surface: Surface,
  tryExtraWrites: boolean,
  redirectRead?: string,
  switchToEdit = false,
  voiceProbe: boolean | 'call' = false,
) {
  return `<!doctype html><meta name="viewport" content="width=device-width, initial-scale=1">
    <style>
      textarea, button { display: block; min-height: 44px; font-size: 16px; touch-action: manipulation; }
      [hidden], .library-composer [role=log] { display: none !important; }
    </style>
    ${surface.button}
    <div id="chat-dock-slot" ${'terminalJob' in surface.target ? 'class="job-conversation-models"' : ''}><section ${surface.chat}>
      <div role="log" style="min-height: 40px"></div>
      <aiur-composer><textarea></textarea><button disabled>Send</button></aiur-composer>
    </section></div>
    <script>
      const section = document.querySelector('#chat-dock-slot section');
      const open = document.querySelector('button:not(aiur-composer button)');
      if (${surface.target.surface === 'game'}) {
        const ask = document.querySelector('#ask');
        open.onclick = () => { ask.hidden = false; };
        ask.onclick = () => {
          if (${switchToEdit}) window.history.replaceState(null, '', '?mode=edit');
          section.hidden = false;
        };
      } else if (open) open.onclick = () => {
        section.hidden = false;
        section.classList.remove('library-composer');
        if (${'terminalJob' in surface.target}) load();
      };
      function render(turn) {
        if (!turn) return;
        const prompt = document.createElement('p');
        prompt.textContent = turn.prompt;
        const journal = document.querySelector('[role=log]');
        journal.replaceChildren(prompt);
        if (!turn.reply) return;
        const reply = document.createElement('div');
        reply.className = 'ogm-message-agent';
        if (${surface.target.surface === 'ticket'}) reply.textContent = turn.reply;
        else {
          const text = document.createElement('p');
          text.textContent = turn.reply;
          reply.append(text);
        }
        journal.append(reply);
      }
      const path = ${JSON.stringify(surface.send)};
      const send = document.querySelector('aiur-composer button');
      const setup = ${JSON.stringify(surface.target.surface === 'editor' ? editorSetup : [])};
      const probes = ${Boolean(voiceProbe)} ? [fetch('/api/v1/voice/token', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ target: { kind: 'ticket', game_id: 'g_qa', ticket: '42', creator_id: 'qa-owner' } }) })] : [];
      function load() { return Promise.all([fetch(path), ...setup.map((url) => fetch(url, { method: 'POST' })), ...probes]).then(async ([history, ...receipts]) => {
        if (receipts.some((response) => !response.ok)) return;
        if (${voiceProbe === 'call'}) {
          const { url } = await receipts.at(-1).json();
          await new Promise((resolve) => {
            const socket = new WebSocket(url + '?call=1');
            socket.onerror = socket.onclose = resolve;
          });
        }
        render(await history.json());
        send.disabled = false;
      }); }
      if (${!('terminalJob' in surface.target)}) load();
      send.onclick = async () => {
        const prompt = document.querySelector('textarea').value;
        const options = {
          method: 'POST', headers: { 'content-type': 'application/json', 'x-ogm-web-build': '${sha}' },
          body: JSON.stringify({ ${surface.key}: prompt })
        };
        const sent = await fetch(path, options);
        if (${tryExtraWrites}) await Promise.allSettled([fetch(path, options), fetch('/api/v1/jobs', options)]);
        const redirectRead = ${JSON.stringify(redirectRead ?? '')};
        if (redirectRead) await fetch(redirectRead).catch(() => {});
        render(await sent.json());
      };
    </script>`;
}

type FixtureOptions = {
  tryExtraWrites?: boolean;
  redirect?: 'page' | 'history' | 'identity';
  dropReplyOnReload?: boolean;
  newJob?: boolean;
  switchToEdit?: 'open' | 'reload';
  voiceProbe?: boolean | 'call';
};

async function serveFixture(
  surface: Surface,
  {
    tryExtraWrites = false,
    redirect,
    dropReplyOnReload = false,
    switchToEdit,
    voiceProbe = false,
  }: FixtureOptions = {},
) {
  const writes: string[] = [];
  let documents = 0;
  let savedHistoryReads = 0;
  let aliasRequests = 0;
  let voiceUpgrades = 0;
  let turn: { prompt: string; reply: string } | null = null;
  const redirectRead = redirect === 'history' ? surface.send : redirect === 'identity' ? '/api/v1/me' : undefined;
  const server = createServer(async (request, response) => {
    const url = request.url ?? '/';
    const redirectToAlias = () => {
      const { port } = server.address() as AddressInfo;
      response.writeHead(302, { location: `http://127.0.0.1:${port}/public-alias` }).end();
    };
    if (request.method === 'POST') writes.push(url);
    if (url === surface.page) {
      documents++;
      if (redirect === 'page') return redirectToAlias();
      const changeMode = switchToEdit === (documents === 1 ? 'open' : 'reload');
      response
        .writeHead(200, { 'content-type': 'text/html' })
        .end(fixtureHtml(surface, tryExtraWrites, redirectRead, changeMode, voiceProbe));
      return;
    }
    if (request.method === 'GET' && url === redirectRead && turn && documents === 1) return redirectToAlias();
    if (url === '/public-alias') aliasRequests++;
    if (request.method === 'POST' && voiceProbe && url === '/api/v1/voice/token') {
      const { port } = server.address() as AddressInfo;
      response.writeHead(200, { 'content-type': 'application/json' }).end(
        JSON.stringify({
          token: 'vct1.fixture.test',
          expires_at: '2099-01-01T00:00:00.000Z',
          url: `ws://127.0.0.1:${port}/custom-voice`,
        }),
      );
      return;
    }
    if (request.method === 'POST' && editorSetup.includes(url)) {
      response.writeHead(204).end();
      return;
    }
    if (url !== surface.send) {
      response.writeHead(404).end();
      return;
    }
    if (request.method === 'POST') {
      request.setEncoding('utf8');
      let body = '';
      for await (const chunk of request) body += chunk;
      const prompt = (JSON.parse(body) as Record<string, string>)[surface.key]!;
      turn = { prompt, reply: `Yes, I can read your question. ${prompt.match(/QA-[a-f0-9-]+/u)?.[0] ?? 'No marker'}` };
    } else if (turn) savedHistoryReads++;
    const history = request.method === 'GET' && dropReplyOnReload && turn ? { prompt: turn.prompt } : turn;
    response.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' });
    response.end(JSON.stringify(history));
  });
  server.on('upgrade', (_request, socket) => {
    voiceUpgrades++;
    socket.destroy();
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  return {
    server,
    writes,
    observations: () => ({ documents, savedHistoryReads, aliasRequests, voiceUpgrades, prompt: turn?.prompt }),
  };
}

async function runFixture(
  browser: Awaited<ReturnType<typeof launchWebkit>>,
  surface: Surface,
  options: FixtureOptions = {},
) {
  const { redirect, dropReplyOnReload, newJob } = options;
  const { server, writes, observations } = await serveFixture(surface, options);
  const { port } = server.address() as AddressInfo;
  const origin = `http://${redirect ? 'localhost' : '127.0.0.1'}:${port}`;
  const out = mkdtempSync(join(tmpdir(), 'chat-e2e-browser-'));
  const existingWork = { jobs: ['existing-job'], tickets: ['existing-issue'] };
  let recorded = false;
  const snapshot = vi.fn(async () =>
    newJob && recorded ? { ...existingWork, jobs: [...existingWork.jobs, 'new-job'] } : existingWork,
  );
  const checkDeployment = vi.fn(async () => {});
  try {
    const result = await chatE2e(browser, {
      origin,
      sha,
      out,
      target: surface.target,
      cookie: { name: 'session', value: 'fixture-cookie' },
      ...(redirect ? { publicOrigins: [`http://127.0.0.1:${port}`] } : {}),
      ...(dropReplyOnReload ? { historyTimeoutMs: 1_000 } : {}),
      snapshot,
      checkDeployment,
      encode(webm, mp4, start) {
        encodeMp4(webm, mp4, start);
        recorded = true;
      },
    });
    expect(snapshot).toHaveBeenCalledTimes(2);
    expect(checkDeployment).toHaveBeenCalledOnce();
    return { result, writes, ...observations(), out };
  } finally {
    await new Promise<void>((resolve, reject) => {
      server.close((error) => (error ? reject(error) : resolve()));
      server.closeAllConnections();
    });
  }
}

// Panel editors render the composer immediately, with their transcript hidden until Chat is opened.
const panelEditor = {
  ...surfaces[0]!,
  button: '<nav aria-label="Editor panels"><button>Chat</button></nav>',
  chat: 'id="edit-chat" class="library-composer"',
};
const replySurfaces = [...surfaces, panelEditor];

describe.skipIf(!hasFfmpeg())('preview chat WebKit checks (ffmpeg required for MP4 evidence)', () => {
  let browser: Awaited<ReturnType<typeof launchWebkit>>;
  beforeAll(async () => {
    browser = await launchWebkit();
  }, 60_000);
  afterAll(async () => {
    await browser?.close();
  });

  it.each(replySurfaces)('sends once and reloads persisted history from $target.surface chat', async (surface) => {
    const { result, writes, documents, savedHistoryReads, out, prompt } = await runFixture(browser, surface);
    expect(result).toMatchObject({
      ok: true,
      surface: surface.target.surface,
      replyMs: expect.any(Number),
      work: { jobs: 0, tickets: 0 },
      stills: [join(out, 'reply.png'), join(out, 'history.png')],
      mp4: join(out, 'chat.mp4'),
    });
    expect(writes.filter((path) => path === surface.send)).toEqual([surface.send]);
    if ('terminalJob' in surface.target) {
      expect(prompt).toMatch(/please don't retry or change anything\. Can you explain how this task ended\?/u);
    }
    const setupWrites = surface.target.surface === 'editor' ? [...editorSetup, ...editorSetup] : [];
    expect(writes.filter((path) => path !== surface.send).sort()).toEqual(setupWrites.sort());
    expect(documents).toBe(2);
    expect(savedHistoryReads).toBe(1);
    for (const still of result.stills) expect(readFileSync(still).subarray(1, 4).toString()).toBe('PNG');
    expect(readFileSync(result.mp4!).subarray(4, 8).toString()).toBe('ftyp');
    expect(JSON.parse(readFileSync(join(out, 'chat-e2e.json'), 'utf8'))).toEqual(result);
  });

  it.each([surfaces[0]!, surfaces.find(({ target }) => 'terminalJob' in target)!])(
    'blocks duplicate turns and legacy job admission from $target.surface chat',
    async (surface) => {
      const { result, writes, savedHistoryReads } = await runFixture(browser, surface, { tryExtraWrites: true });
      expect(writes.filter((path) => !editorSetup.includes(path))).toEqual([surface.send]);
      expect(result.ok).toBe(false);
      expect(result.failures).toEqual([expect.stringContaining('POST /api/v1/games/g_qa/conversation/messages')]);
      expect(result.failures[0]).toContain('POST /api/v1/jobs');
      expect(savedHistoryReads).toBe(1);
    },
  );

  it.each(['open', 'reload'] as const)('fails if game chat switches to the editor on %s', async (switchToEdit) => {
    const surface = surfaces.find(({ target }) => target.surface === 'game')!;
    const { result, writes } = await runFixture(browser, surface, { switchToEdit });
    expect(result).toMatchObject({ ok: false, failures: ['game chat left play mode'] });
    expect(writes).toEqual(switchToEdit === 'open' ? [] : [surface.send]);
  });

  it('permits the real ticket composer token probe but still sends only one question', async () => {
    const surface = surfaces.find(({ target }) => target.surface === 'ticket')!;
    const { result, writes } = await runFixture(browser, surface, { voiceProbe: true });
    expect(result.ok).toBe(true);
    expect(writes.filter((path) => path === surface.send)).toEqual([surface.send]);
    expect(writes.filter((path) => path === '/api/v1/voice/token')).toHaveLength(2);
  });

  it('blocks a voice call even after the selected ticket receives a real-shaped token', async () => {
    const surface = surfaces.find(({ target }) => target.surface === 'ticket')!;
    const { result, writes, voiceUpgrades } = await runFixture(browser, surface, { voiceProbe: 'call' });
    expect(result).toMatchObject({ ok: false, failures: ['browser requests blocked: voice call'] });
    expect(writes.filter((path) => path === surface.send)).toEqual([surface.send]);
    expect(writes.filter((path) => path === '/api/v1/voice/token')).toHaveLength(2);
    expect(voiceUpgrades).toBe(0);
  });

  it.each([
    { redirect: 'page', route: '/all', documents: 1 },
    { redirect: 'history', route: '/api/v1/me/executor/thread/messages', documents: 2 },
    { redirect: 'identity', route: '/api/v1/me', documents: 2 },
  ] as const)('stops a $redirect redirect before contacting the configured public alias', async (scenario) => {
    const surface = surfaces[1]!;
    const { result, writes, documents, aliasRequests } = await runFixture(browser, surface, {
      redirect: scenario.redirect,
    });
    expect(result.ok).toBe(false);
    expect(result.failures).toEqual(expect.arrayContaining([expect.stringContaining(`GET ${scenario.route}`)]));
    expect(documents).toBe(scenario.documents);
    expect(aliasRequests).toBe(0);
    expect(writes).toEqual(scenario.redirect === 'page' ? [] : [surface.send]);
  });

  it('fails when the reply disappears on reload and a new job appears', async () => {
    const surface = surfaces[1]!;
    const { result, writes, savedHistoryReads, out } = await runFixture(browser, surface, {
      dropReplyOnReload: true,
      newJob: true,
    });
    expect(result).toMatchObject({
      ok: false,
      work: { jobs: 1, tickets: 0 },
      failures: ['refreshed thread is missing the question or agent reply', 'new work appeared: 1 jobs, 0 tickets'],
      stills: [join(out, 'reply.png'), join(out, 'failure.png')],
    });
    expect(writes).toEqual([surface.send]);
    expect(savedHistoryReads).toBe(1);
  });
});
