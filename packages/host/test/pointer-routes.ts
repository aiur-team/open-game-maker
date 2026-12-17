import type { ServerResponse } from 'node:http';

type Html = (response: ServerResponse, body: string) => void;
type File = (response: ServerResponse, path: string, headers?: Record<string, string>) => Promise<void>;

export function servePointerApp(url: string | undefined, response: ServerResponse, html: Html): boolean {
  if (new URL(url ?? '/', 'http://127.0.0.1').searchParams.get('template') === 'pointer') {
    html(
      response,
      '<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>html,body,#game{margin:0;width:100%;height:100%}#pointer-menu{position:absolute;top:14px;right:16px;z-index:1;width:48px;height:48px;border-radius:50%;border:1px solid #fff6;color:white;background:#343344;font-size:22px}</style><div id="game"></div><button id="pointer-menu" aria-label="Menu" aria-pressed="false">☰</button><script type="module" src="/app.js"></script>',
    );
    return true;
  }
  return false;
}

export async function serveFixtureGame(
  path: string,
  response: ServerResponse,
  root: string,
  html: Html,
  file: File,
): Promise<boolean> {
  if (path === '/g/live-edit/draft-1/game.js') {
    await file(response, `${root}/dist/test/live-edit-game/main.js`);
    return true;
  }
  if (path === '/game.js') {
    await file(response, `${root}/dist/test/stub-game/main.js`);
    return true;
  }
  if (/^\/[gp]\/pointer-game\/draft-1\/game\.js$/u.test(path)) {
    await file(response, `${root}/dist/test/pointer-game/main.js`, { 'access-control-allow-origin': '*' });
    return true;
  }
  if (/^\/[gp]\/pointer-game\/draft-1\/index\.html$/u.test(path)) {
    response.setHeader('access-control-allow-origin', '*');
    if (path.startsWith('/p/'))
      response.setHeader('content-security-policy', 'sandbox allow-scripts allow-pointer-lock');
    html(
      response,
      '<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>html,body{width:100%;height:100%;margin:0;background:#161925;display:grid;place-items:center}#pointer-board{width:100%;height:100%;background:#315445 center/cover no-repeat}#pointer-board.fitted{width:min(100vw,200vh);height:min(100vh,50vw)}</style><div id="pointer-board" aria-label="Mouse-driven test board"></div><script>if (new URLSearchParams(location.search).has("scene")) document.querySelector("#pointer-board").style.backgroundImage="url(/pointer-background.jpg)"</script><script type="module" src="./game.js"></script>',
    );
    return true;
  }
  return false;
}
