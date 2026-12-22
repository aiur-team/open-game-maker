import { afterAll, beforeAll, expect, it } from 'vitest';

import { openGameLink } from '../src/qa-game-link.js';
import { installPlayTrace } from '../src/qa-play-check.js';

type Browser = Awaited<ReturnType<(typeof import('@ogm/gm-verify'))['launch']>>;
const app = 'http://app.example.test';
const games = 'http://games.example.test';
let browser: Browser;

beforeAll(async () => {
  const { launch } = await import('@ogm/gm-verify');
  // eslint-disable-next-line no-restricted-properties
  browser = await launch(process.env.GM_VERIFY_SOFTWARE_GL === '1');
}, 60_000);
afterAll(async () => browser?.close());

/** The app's page at a game's link: it asks for the version's design, then opens the game or offers to try again. */
const screen = (build: string, starts: boolean) => `<!doctype html><body><script>
  fetch('/api/v1/games/g1/builds/${build}/design').then((answer) => {
    document.body.innerHTML = answer.ok
      ? '<iframe src="${games}/g/g1/${build}/index.html"></iframe>'
      : '<button>Try again</button>';
    if (answer.ok && ${starts}) window.__playTrace.push({ ms: 1, dir: 'in', t: 'load.done', n: 1 });
  });
</script>`;

async function open({ build = 'b1', design = 200, starts = true, expectBuild = true } = {}) {
  const context = await browser.newContext();
  await context.addInitScript(installPlayTrace, 0);
  await context.route('**/*', (route) => {
    const { pathname } = new URL(route.request().url());
    if (pathname.endsWith('/design')) return route.fulfill({ status: design, json: {} });
    const body = pathname === '/g/g1' ? screen(build, starts) : 'The game';
    return route.fulfill({ contentType: 'text/html', body });
  });
  const httpErrors: Parameters<typeof openGameLink>[3] = [];
  const seen = await openGameLink(
    context,
    { app, games, gameId: 'g1', buildId: 'b1' },
    expectBuild,
    httpErrors,
    3_000,
  ).then(
    () => 'the game',
    (error: Error) => error.message,
  );
  await context.close();
  return { seen, httpErrors };
}

it('opens the released version of a game through its link', async () => {
  expect(await open()).toEqual({ seen: 'the game', httpErrors: [] });
});

it('says what a player sees when the link is dead, and which request failed', async () => {
  const url = `${app}/api/v1/games/g1/builds/b1/design`;
  expect(await open({ design: 404 })).toEqual({
    seen: 'the link to the game shows Try again',
    httpErrors: [{ url, method: 'GET', status: 404 }],
  });
  expect((await open({ starts: false })).seen).toBe('the link to the game did not reach a ready first frame');
});

it('accepts another version only when none is expected', async () => {
  expect((await open({ build: 'b2' })).seen).toMatch('opened a different build than the one published');
  expect((await open({ build: 'b2', expectBuild: false })).seen).toBe('the game');
});
