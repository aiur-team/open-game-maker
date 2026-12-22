import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { newGameSteps, type CreatedGame } from '../src/qa-new-game-steps.js';

vi.mock('../src/qa-new-game-voice.js', () => ({
  prepareNewGameVoice: vi.fn(),
  dictateNewGameTurn: async (page: Parameters<typeof newGameSteps>[0], path: string) => {
    if (path !== '/api/v1/jobs/draft%3Ad_qa/chat') throw new Error('Voice did not target the actual draft');
    const message = 'Make the sky blue.';
    await page.getByRole('textbox', { name: 'Type or talk' }).fill(message);
    await page.getByRole('button', { name: 'Send' }).click();
    return message;
  },
}));

type Browser = Awaited<ReturnType<(typeof import('@ogm/gm-verify'))['launch']>>;
let browser: Browser;

// A small interactive boundary fixture exercises actual browser clicks, response capture, two turns and redirect.
const html = `<!doctype html><html><head>
<style>@media (orientation: landscape) { .skip-compact { display: none; } }</style>
</head><body><main id="root"></main><script>
const root = document.querySelector('#root');
const button = (text, action) => { const b = document.createElement('button'); b.textContent = text; b.onclick = action; root.append(b); return b; };
function screen(title) { root.replaceChildren(); const h = document.createElement('h1'); h.textContent = title; root.append(h); }
function pick(title, choice, next) { screen(title); button(choice, () => { button('Next', next); }); }
function talk() {
  screen('Talk it through');
  const log = document.createElement('div'); log.className = 'talk-log'; root.append(log);
  const reply = (message) => {
    const line = document.createElement('p');
    line.className = 'ogm-message-agent';
    line.textContent = message;
    log.append(line);
  };
  setTimeout(() => reply('Tell me about the game.'), 25);
  const composer = document.createElement('div'); const shadow = composer.attachShadow({ mode: 'open' });
  const text = document.createElement('textarea'); text.placeholder = 'Type or talk'; shadow.append(text); root.append(composer);
  let count = 0;
  const finish = button('Make the plan', async () => {
    const game = await fetch('/api/v1/games', { method: 'POST' });
    if (!game.ok) return;
    await fetch('/api/v1/jobs', { method: 'POST' });
    location.href = '/all?spotlight=g_123';
  });
  finish.disabled = true;
  let recommended = false;
  button('Send', async () => {
    if (!text.value) return;
    const value = text.value;
    text.value = '';
    await fetch('/api/v1/jobs/draft%3Ad_qa/chat', { method: 'POST', body: JSON.stringify({text: value}) });
    count++;
    if (count === 1 && /recommend/i.test(value)) {
      reply('I recommend a small forest game.');
      recommended = true;
    }
    if (count === 2 && /sky blue/i.test(value)) reply('Yes, the sky will be blue.');
    if (count === 3 && recommended && /agree/i.test(value)) finish.disabled = false;
  });
}
const image = 'data:image/gif;base64,R0lGODlhAQABAIABAAAAAP///yH5BAEKAAEALAAAAAABAAEAAAICTAEAOw==';
function background() {
  screen('Background');
  const preview = document.createElement('div'); preview.dataset.part = 'background-preview';
  preview.innerHTML = '<img class="ogm-background-logo" src="' + image + '">'; root.append(preview);
  button('Continue without choosing', talk);
}
function logo() {
  screen('Logo');
  const input = document.createElement('textarea'); input.placeholder = 'Describe your logo'; root.append(input);
  button('Send', () => {
    if (!input.value) return;
    const option = button('Logo 1', () => {
      option.setAttribute('aria-pressed', 'true');
      const preview = document.createElement('div'); preview.dataset.part = 'logo-preview';
      preview.innerHTML = '<img src="' + image + '">'; root.append(preview);
      button('Next', background);
    });
    option.setAttribute('aria-pressed', 'false');
  });
}
function sound() {
  screen('Music and sound');
  button('Music, 2 assets', () => {
    screen('Music and sound');
    button('Chiptune, 1 assets', () => {
      screen('Music and sound');
      const track = document.createElement('div');
      track.className = 'asset-browser-track';
      const select = button('Select QA track', () => {
        select.setAttribute('aria-pressed', 'true');
        thumb.disabled = false;
      });
      select.setAttribute('aria-pressed', 'false');
      track.append(select);
      root.append(track);
      const thumb = button('Thumbs up on the selection', () => {
        apply.disabled = false;
      });
      const apply = button('Apply to the selection', () => {
        track.append(button('Review QA track, thumbs up', () => {}));
        next.disabled = false;
      });
      thumb.disabled = apply.disabled = true;
      const next = button('Next', fonts);
      next.disabled = true;
    });
  });
  button('Skip', fonts).className = 'skip-compact';
  button('Next', fonts);
}
function fonts() { screen('Fonts'); button('Skip', logo); button('Next', logo); }
function assets() { screen('Assets'); button('Skip', sound); }
function players() { pick('Players', 'Solo', assets); }
function world() { pick('World', 'Forest', players); }
function art() { screen('Look'); button('Pixel art', () => { screen('Look'); button('Kenney 1-Bit', () => { screen('Look'); button('Select Kenney 1-Bit', () => { screen('Look'); button('Next', world); }); }); }); }
function vibe() { pick('Vibe', 'Cozy', art); }
function genre() { pick('Genre', 'Adventure', vibe); }
if (location.search) { root.innerHTML = '<div data-game-id="g_123"><p class="games-spotlight-job">Building</p></div>'; }
else if (matchMedia('(orientation: landscape)').matches) {
  const close = button('Close game', () => { close.remove(); button('New game', genre); });
}
else { button('New game', genre); }
</script></body></html>`;

beforeAll(async () => {
  browser = await (await import('@ogm/gm-verify')).launch(true);
}, 60_000);
afterAll(async () => {
  await browser?.close();
});

async function journey(status: number, viewport = { width: 390, height: 844 }) {
  const posts: string[] = [];
  const server = createServer((request, response) => {
    const path = new URL(request.url ?? '/', 'http://127.0.0.1').pathname;
    if (request.method === 'POST') posts.push(path);
    if (path === '/api/v1/games') {
      response.writeHead(status, { 'content-type': 'application/json' });
      response.end(JSON.stringify(status === 201 ? { id: 'g_123' } : { details: { gameId: 'g_123' } }));
    } else if (path === '/api/v1/jobs') {
      response.writeHead(201, { 'content-type': 'application/json' });
      response.end(JSON.stringify({ jobId: 'j_123' }));
    } else if (path === '/api/v1/jobs/draft%3Ad_qa/chat') {
      response.writeHead(200, { 'content-type': 'application/json' });
      response.end('{}');
    } else {
      response.writeHead(200, { 'content-type': 'text/html' });
      response.end(html);
    }
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const context = await browser.newContext({ viewport });
  try {
    const page = await context.newPage();
    const stills: string[] = [];
    const created: CreatedGame[] = [];
    const result = newGameSteps(
      page,
      origin,
      async (name) => {
        stills.push(name);
      },
      (game) => {
        created.push(game);
      },
    );
    return {
      result: await result.then(
        (value) => ({ value }),
        (error: Error) => ({ error: error.message }),
      ),
      stills,
      created,
      posts,
    };
  } finally {
    await context.close();
    await new Promise<void>((resolve, reject) => server.close((error) => (error ? reject(error) : resolve())));
  }
}

describe('New Game browser steps', () => {
  it('finishes after a recommendation and scope agreement and records the choice screens', async () => {
    const result = await journey(201);
    expect(result.result).toMatchObject({ value: { gameId: 'g_123', requestId: 'j_123' } });
    expect('value' in result.result ? result.result.value.turns[1] : undefined).toBe('Make the sky blue.');
    expect('value' in result.result ? result.result.value.finishedAt : undefined).toEqual(expect.any(Number));
    expect(result.created).toEqual([{ id: 'g_123', status: 201, ok: true }]);
    expect(result.stills.slice(-11)).toEqual([
      'adjust',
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
    expect(result.stills).toContain('library');
    expect(result.posts).toEqual([...Array(3).fill('/api/v1/jobs/draft%3Ad_qa/chat'), '/api/v1/games', '/api/v1/jobs']);
  });
  it('closes an open spotlight and continues through Music and sound, Fonts and Logo in landscape', async () => {
    const result = await journey(201, { width: 844, height: 390 });
    expect(result.result).toMatchObject({ value: { gameId: 'g_123', requestId: 'j_123' } });
  });
  it('retains the game ID when provisioning returns 502', async () => {
    const result = await journey(502);
    expect(result.result).toEqual({ error: 'game creation returned 502' });
    expect(result.created).toEqual([{ id: 'g_123', status: 502, ok: false }]);
    expect(result.posts).toEqual([...Array(3).fill('/api/v1/jobs/draft%3Ad_qa/chat'), '/api/v1/games']);
  });
});
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
