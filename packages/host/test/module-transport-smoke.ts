import { createServer, type Server } from 'node:http';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { chromium, webkit } from '@playwright/test';

const root = fileURLToPath(new URL('..', import.meta.url));
const bundle = async (contents: string) =>
  (
    await build({
      stdin: { contents, resolveDir: root, loader: 'js' },
      bundle: true,
      write: false,
      format: 'iife',
      platform: 'browser',
    })
  ).outputFiles[0]!.text;
const parentScript = await bundle(`
  import { serveAssetPort } from './src/asset-broker.ts';
  const frame = document.querySelector('iframe');
  frame.addEventListener('load', () => {
    const channel = new MessageChannel();
    serveAssetPort(channel.port1, 'game', 'build');
    frame.contentWindow.postMessage({type:'assets'}, '*', [channel.port2]);
  }, {once:true});
  window.addEventListener('message', event => {
    if (event.source === frame.contentWindow && event.origin === 'null') window.fixtureResult = event.data;
  });
  frame.src = window.fixtureFrame;
`);
const frameScript = await bundle(`
  import { createAssetClient } from './src/asset-client.ts';
  import { createAssetFetch } from './src/asset-fetch.ts';
  import { createModuleHooks } from './src/module-source.ts';
  import { createNativeModuleLoader } from './src/native-module-loader.ts';
  window.addEventListener('message', event => {
    if (event.source !== window.parent || event.data?.type !== 'assets' || event.ports.length !== 1) return;
    const client = createAssetClient(event.ports[0]);
    const root = new URL('./', location.href).href;
    if (${process.argv.includes('--native')}) {
      void (async () => {
        try {
          globalThis.fetch = createAssetFetch(root, 'game', 'build', client);
          const loader = createNativeModuleLoader({hooks:createModuleHooks(root, client), nonce:'fixture-nonce',
            resolve:(name, parent) => new URL(name === 'alias' ? 'dep.js' : name, parent).href});
          const module = await loader.load(new URL('entry.js', root).href);
          const cycle = module.cycle();
          const [fresh, freshAgain] = await Promise.all([module.fresh(), module.fresh()]);
          if (fresh !== freshAgain) throw new Error('concurrent imports lost module identity');
          const json = await module.json();
          const asset = await module.asset();
          const media = await module.media();
          const head = await module.head();
          parent.postMessage({type:'ready', value:module.value, cycle, here:module.here, extra:fresh.extra, json:json.default.answer, asset:asset.score, assetUrl:asset.url, cloneUrl:asset.cloneUrl, media, head}, '*');
          window.addEventListener('message', async event => {
            if (event.source !== window.parent || event.data?.type !== 'later') return;
            try { await module.later(); parent.postMessage({type:'unexpected-access'}, '*'); }
            catch {
              const response = await fetch('./denied.json');
              parent.postMessage({type:'revoked', assetStatus:response.status}, '*');
            }
          });
        } catch (error) { parent.postMessage({type:'error', message:String(error)}, '*'); }
      })();
      return;
    }
    window.esmsInitOptions = { shimMode: true, noLoadEventRetriggers: true, ...createModuleHooks(root, client) };
    const script = document.createElement('script');
    script.src = '/shim.js';
    script.onload = async () => {
      try {
        window.importShim.addImportMap({ imports: { alias: new URL('dep.js', root).href } });
        const module = await window.importShim(new URL('entry.js', root).href);
        parent.postMessage({type:'ready', value:module.value, cycle:module.cycle()}, '*');
        window.addEventListener('message', async event => {
          if (event.source !== window.parent || event.data?.type !== 'later') return;
          try { await module.later(); parent.postMessage({type:'unexpected-access'}, '*'); }
          catch { parent.postMessage({type:'revoked'}, '*'); }
        });
      } catch (error) { parent.postMessage({type:'error', message:String(error)}, '*'); }
    };
    script.onerror = () => parent.postMessage({type:'error', message:'shim load failed'}, '*');
    document.head.append(script);
  }, {once:true});
`);
const shim = await readFile(new URL('../node_modules/es-module-shims/dist/es-module-shims.js', import.meta.url));
const modules: Record<string, string> = {
  'entry.js': `import { value as dependency } from ${process.argv.includes('--native') ? "'\\x61lias'" : "'alias'"}; import { set } from './cycle-a.js'; import { read } from './cycle-b.js'; ${process.argv.includes('--native') ? "import config from './config.json' with {type:'json'}; const globalThis = {};" : ''} export const value = dependency + ${process.argv.includes('--native') ? 'config.step' : '1'}; export const later = () => import('./later.js?rev=1'); export const fresh = () => import('./fresh.js?rev=1'); export const json = () => import('./second.json', {with:{type:'json'}}); export const asset = async () => {const r=await fetch('./asset.json'); const c=r.clone(); return {...await r.json(),url:r.url,cloneUrl:c.url};}; export const media = async () => {const r=await fetch('./video.mp4',{headers:{range:'bytes=1-3'}}); return [r.status,r.headers.get('content-type'),r.headers.get('content-range'),await r.text()];}; export const head = async () => {const r=await fetch('./video.mp4',{method:'HEAD'}); return [r.status,r.headers.get('content-length'),await r.text()];}; export const here = import.meta.url; export function cycle() { set(2); return read(); }`,
  'dep.js': 'export const value = 41;',
  'cycle-a.js': `import { read } from './cycle-b.js'; export let current = 1; export function set(value) { current = value; } export const get = () => read();`,
  'cycle-b.js': `import { current } from './cycle-a.js'; export const read = () => current;`,
  'fresh.js': `import { current } from './cycle-a.js'; export const extra = current + 40;`,
  'config.json': '{"step":1}',
  'second.json': '{"answer":42}',
  'asset.json': '{"score":43}',
  'video.mp4': 'abcde',
  'later.js': 'export default 99;',
};
const paths: string[] = [];
const frameSites: string[] = [];
let gamesOrigin = '';
const app = createServer((request, response) => {
  const path = new URL(request.url ?? '/', 'http://127.0.0.1').pathname;
  if (path === '/parent.js') return response.writeHead(200, { 'content-type': 'text/javascript' }).end(parentScript);
  if (path.startsWith('/api/v1/artifacts/bytes/game/build/')) {
    paths.push(path);
    if (!request.headers.cookie?.includes('session=ok') || request.headers['x-ogm-artifact-request'] !== '1')
      return response.writeHead(404).end();
    const name = path.slice('/api/v1/artifacts/bytes/game/build/'.length);
    if (!modules[name]) return response.writeHead(404).end();
    const content = modules[name];
    const type = name.endsWith('.mp4') ? 'video/mp4' : 'application/octet-stream';
    const headers = { 'content-type': 'application/octet-stream', 'x-ogm-asset-content-type': type };
    if (request.method === 'HEAD')
      return response.writeHead(200, { ...headers, 'content-length': Buffer.byteLength(content) }).end();
    if (request.headers.range === 'bytes=1-3')
      return response
        .writeHead(206, { ...headers, 'content-range': 'bytes 1-3/5', 'content-length': 3 })
        .end(content.slice(1, 4));
    return response.writeHead(200, headers).end(content);
  }
  response.writeHead(200, { 'content-type': 'text/html', 'set-cookie': 'session=ok; Path=/; SameSite=Lax' });
  response.end(
    `<!doctype html><iframe sandbox="allow-scripts"></iframe><script>window.fixtureFrame=${JSON.stringify(`${gamesOrigin}/r/game/build/index.html`)}</script><script src="/parent.js"></script>`,
  );
});
const games = createServer((request, response) => {
  const path = new URL(request.url ?? '/', 'http://127.0.0.1').pathname;
  if (path.endsWith('/index.html')) frameSites.push(request.headers['sec-fetch-site'] ?? 'missing');
  response.setHeader('access-control-allow-origin', '*');
  if (path === '/frame.js') return response.writeHead(200, { 'content-type': 'text/javascript' }).end(frameScript);
  if (path === '/shim.js') return response.writeHead(200, { 'content-type': 'text/javascript' }).end(shim);
  response.writeHead(200, {
    'content-type': 'text/html',
    'content-security-policy': `default-src 'none'; script-src ${gamesOrigin} blob: 'nonce-fixture-nonce' 'wasm-unsafe-eval'; connect-src ${gamesOrigin} blob:;`,
  });
  response.end('<!doctype html><script src="/frame.js"></script>');
});

async function listen(server: Server): Promise<number> {
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  return (server.address() as { port: number }).port;
}

try {
  const gamePort = await listen(games);
  gamesOrigin = `http://localhost:${gamePort}`;
  const appPort = await listen(app);
  const engines = process.argv.includes('--chromium')
    ? [chromium]
    : process.argv.includes('--webkit')
      ? [webkit]
      : [chromium, webkit];
  for (const engine of engines) {
    const browser = await engine.launch({
      headless: true,
      ...(engine === chromium
        ? { args: ['--use-gl=angle', '--use-angle=swiftshader', '--ignore-gpu-blocklist', '--disable-gpu'] }
        : {}),
    });
    try {
      const page = await browser.newPage();
      await page.goto(`http://127.0.0.1:${appPort}/`);
      await page.waitForFunction(
        () => (window as unknown as { fixtureResult?: { type: string } }).fixtureResult?.type,
        null,
        { timeout: 20_000 },
      );
      const ready = await page.evaluate(() => (window as unknown as { fixtureResult: unknown }).fixtureResult);
      if (
        (ready as { type?: unknown; value?: unknown }).type !== 'ready' ||
        (ready as { value?: unknown }).value !== 42 ||
        (ready as { cycle?: unknown }).cycle !== 2
      )
        throw new Error(`${engine.name()}: ${JSON.stringify(ready)}`);
      if (process.argv.includes('--native') && !(ready as { here?: string }).here?.endsWith('/r/game/build/entry.js'))
        throw new Error(`${engine.name()}: incorrect import.meta.url: ${JSON.stringify(ready)}`);
      if (process.argv.includes('--native') && (ready as { extra?: number }).extra !== 42)
        throw new Error(`${engine.name()}: dynamic import lost module identity: ${JSON.stringify(ready)}`);
      if (process.argv.includes('--native') && (ready as { json?: number }).json !== 42)
        throw new Error(`${engine.name()}: JSON import failed: ${JSON.stringify(ready)}`);
      if (process.argv.includes('--native') && (ready as { asset?: number }).asset !== 43)
        throw new Error(`${engine.name()}: runtime asset fetch failed: ${JSON.stringify(ready)}`);
      if (
        process.argv.includes('--native') &&
        (!(ready as { assetUrl?: string }).assetUrl?.endsWith('/r/game/build/asset.json') ||
          (ready as { cloneUrl?: string }).cloneUrl !== (ready as { assetUrl?: string }).assetUrl)
      )
        throw new Error(`${engine.name()}: runtime asset response URL failed: ${JSON.stringify(ready)}`);
      if (
        process.argv.includes('--native') &&
        JSON.stringify((ready as { media?: unknown }).media) !==
          JSON.stringify([206, 'video/mp4', 'bytes 1-3/5', 'bcd'])
      )
        throw new Error(`${engine.name()}: media range failed: ${JSON.stringify(ready)}`);
      if (
        process.argv.includes('--native') &&
        JSON.stringify((ready as { head?: unknown }).head) !== JSON.stringify([200, '5', ''])
      )
        throw new Error(`${engine.name()}: media HEAD failed: ${JSON.stringify(ready)}`);
      await page.context().clearCookies();
      await page.evaluate(() => {
        (window as unknown as { fixtureResult?: unknown }).fixtureResult = undefined;
        document.querySelector('iframe')!.contentWindow!.postMessage({ type: 'later' }, '*');
      });
      await page.waitForFunction(
        () => (window as unknown as { fixtureResult?: { type: string } }).fixtureResult?.type,
        null,
        { timeout: 20_000 },
      );
      const revoked = await page.evaluate(() => (window as unknown as { fixtureResult: unknown }).fixtureResult);
      const expectedRevoked = process.argv.includes('--native')
        ? { type: 'revoked', assetStatus: 404 }
        : { type: 'revoked' };
      if (JSON.stringify(revoked) !== JSON.stringify(expectedRevoked))
        throw new Error(`${engine.name()}: ${JSON.stringify(revoked)}`);
      console.log(
        process.argv.includes('--native')
          ? `${engine.name()}: native cyclic modules, import.meta and post-sign-out dynamic import denial passed`
          : `${engine.name()}: opaque module import and session revocation passed`,
      );
    } finally {
      await browser.close();
    }
  }
  if (paths.some((path) => path.includes('session=') || path.includes('grant')))
    throw new Error('Credential in asset URL');
  if (!frameSites.length || frameSites.some((site) => site !== 'cross-site'))
    throw new Error(`Expected a cross-site frame request, received ${JSON.stringify(frameSites)}`);
} finally {
  app.close();
  games.close();
}
