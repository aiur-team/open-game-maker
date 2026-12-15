import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { chromium, webkit } from '@playwright/test';
import { createApp as createGamesHost } from '../../../services/games-host/src/server.js';

const root = fileURLToPath(new URL('..', import.meta.url));
const preview = process.argv.includes('--preview');
const live = process.argv.includes('--live');
const buildId = live
  ? '12345678-1234-1234-1234-123456789abc'
  : preview
    ? 'preview-12345678-1234-1234-1234-123456789abc'
    : 'build';
const parentScript = (
  await build({
    stdin: {
      resolveDir: root,
      loader: 'js',
      contents: process.argv.includes('--frame')
        ? `import { createGameFrame } from './src/frame.ts';
const game=createGameFrame({container:document.body,gamesOrigin:window.gameOrigin,appOrigin:location.origin,gameId:'game',buildId:${JSON.stringify(buildId)},${live ? `live:true,liveTicket:'123',liveVersion:${JSON.stringify(buildId)},` : preview ? "preview:true,previewTicket:'123'," : ''}authenticatedAssets:true,build:'draft',mode:'play',playerIndex:0,capabilities:[],role:()=>'owner',params:{seed:'42'},onError:error=>{window.probeResult={kind:'host-error',message:error.message}}});
const frame=game.iframe;
window.addEventListener('message', event => {
  if(event.source!==frame.contentWindow || event.origin!=='null') return;
  if(event.data?.type==='ogm.asset.classics-ready') { window.probeHandshake=true; return; }
  window.probeResult=event.data;
});`
        : `import { navigateAssetFrame } from './src/asset-navigate.ts';
const frame=document.createElement('iframe'); frame.sandbox='allow-scripts';
const binding=navigateAssetFrame(frame,{gamesOrigin:window.gameOrigin,gameId:'game',buildId:${JSON.stringify(buildId)},${live ? "liveTicket:'123'," : preview ? "previewTicket:'123'," : ''}params:new URLSearchParams({seed:'42'})});
binding.connected.then(connected => {window.probeHandshake=connected;});
window.addEventListener('message', event => {
  if(event.source!==frame.contentWindow || event.origin!=='null') return;
  if(event.data?.type==='ogm.asset.classics-ready') {
    frame.contentWindow.postMessage({type:'ogm.asset.classics-ack',challenge:event.data.challenge},'*'); return;
  }
  window.probeResult=event.data;
});
document.body.append(frame);`,
    },
    bundle: true,
    write: false,
    format: 'iife',
    platform: 'browser',
  })
).outputFiles[0]!.text;
const runtimeScript = (
  await build({
    entryPoints: [new URL('../src/frame-runtime.ts', import.meta.url).pathname],
    bundle: true,
    write: false,
    format: 'iife',
    globalName: 'OGMFrameRuntime',
    platform: 'browser',
  })
).outputFiles[0]!.text;
let appOrigin = '';
let gameOrigin = '';
let path = '';
let method = '';
let proof = '';
let boundFrame = '';
let gamesHost: ReturnType<typeof createGamesHost>;
const app = createServer((request, response) => {
  if (request.url === '/parent.js')
    return response.writeHead(200, { 'content-type': 'text/javascript' }).end(parentScript);
  if (request.url === '/api/v1/artifacts/frame-bindings' && request.method === 'POST') {
    let body = '';
    request.on('data', (chunk: Buffer) => (body += chunk.toString()));
    request.on('end', () => {
      const input = JSON.parse(body) as { id?: string; game?: string; build?: string; ticket?: string; kind?: string };
      if (
        !request.headers.cookie?.includes('session=ok') ||
        request.headers['x-ogm-artifact-request'] !== '1' ||
        !/^[0-9a-f]{32}$/u.test(input.id ?? '') ||
        input.game !== 'game' ||
        input.build !== buildId ||
        input.kind !== (live ? 'live' : preview ? 'preview' : 'build') ||
        input.ticket !== (live || preview ? '123' : undefined)
      )
        return response.writeHead(404).end();
      boundFrame = `${Buffer.from(JSON.stringify({ id: input.id!, expires: Date.now() + 60 * 60_000 })).toString('base64url')}.${'a'.repeat(43)}`;
      response
        .writeHead(200, { 'content-type': 'application/json' })
        .end(JSON.stringify({ binding: boundFrame, renewInMs: 3_600_000 }));
    });
    return;
  }
  const requestPath = new URL(request.url ?? '/', appOrigin || 'http://127.0.0.1').pathname;
  const assetPrefix = live
    ? `/api/v1/artifacts/live-bytes/game/123/${buildId}/`
    : preview
      ? `/api/v1/artifacts/preview-bytes/game/123/${buildId}/`
      : `/api/v1/artifacts/bytes/game/${buildId}/`;
  if (requestPath.startsWith(assetPrefix)) {
    if (
      !request.headers.cookie?.includes('session=ok') ||
      request.headers['x-ogm-artifact-request'] !== '1' ||
      !boundFrame ||
      request.headers['x-ogm-frame-binding'] !== boundFrame
    )
      return response.writeHead(404).end();
    const files: Record<string, string | Buffer> = {
      'index.html':
        '<!doctype html><html><head><title>Synthetic</title><link rel="modulepreload" href="./dep.js"><link rel="stylesheet" href="./style.css"></head><body><svg viewBox="0 0 1 1"><path d="M0 0h1v1z"/></svg><img id="art" src="./pixel.svg"><script src="./classic.js"></script><script defer src="./defer.js"></script><script type="module" src="./entry.js"></script><script async src="./async-classic.js"></script><script type="module" async src="./async-module.js"></script><script type="module">import {value} from "./dep.js"; window.inlineModule=value===42 && import.meta.url===location.href;</script><script type="module">window.tlaOrder=["first"];await new Promise(resolve=>window.resumeTla=resolve);window.tlaOrder.push("resolved");</script><script type="module">window.tlaOrder.push("second");window.resumeTla();</script></body></html>',
      'classic.js':
        "window.violations=[]; document.addEventListener('securitypolicyviolation',e=>{if(e.blockedURI.includes('/frame-bootstrap/'))window.violations.push(e.violatedDirective+' '+e.blockedURI)}); window.syntheticOrder=['classic']; window.documentStates=[document.readyState]; window.logicalClassicSrc=document.currentScript.src; window.dynamicOrder=[]; window.probePorts=new WeakSet(); const dataGetter=Object.getOwnPropertyDescriptor(MessageEvent.prototype,'data').get; Object.defineProperty(MessageEvent.prototype,'data',{configurable:true,get(){if(this.currentTarget instanceof MessagePort && !window.probePorts.has(this.currentTarget)) window.portLeaked=true; return dataGetter.call(this);}}); document.addEventListener('DOMContentLoaded',()=>{window.syntheticOrder.push('dom');window.documentStates.push(document.readyState)}); addEventListener('load',()=>{window.syntheticOrder.push('load');window.documentStates.push(document.readyState);window.syntheticLoadReached=true});",
      'defer.js': "window.syntheticOrder.push('defer'); window.documentStates.push(document.readyState);",
      'async-classic.js':
        "window.asyncClassic=document.currentScript.async && document.currentScript.src.endsWith('/async-classic.js');",
      'async-module.js':
        "window.asyncModule=window.syntheticOrder.includes('dom') && document.readyState==='interactive';",
      'entry.js': `import {value} from './dep.js'; window.syntheticOrder.push('module'); window.documentStates.push(document.readyState); const data=await (await fetch('./asset.json')).json(); const image=new Image(); const loaded=new Promise((resolve,reject)=>{image.onload=resolve;image.onerror=reject}); image.src='./pixel.svg'; await Promise.all([loaded,image.decode()]); const dynamicImage=image.src.endsWith('/frame-bootstrap/game/${buildId}/pixel.svg'); const dynamicScript=await new Promise((resolve,reject)=>{const script=document.createElement('script');script.onload=()=>resolve(window.dynamicScriptLoaded);script.onerror=reject;script.src=new URL('./dynamic.js',window.logicalClassicSrc).href;document.body.append(script)}); await Promise.all(['ordered-a.js','ordered-b.js'].map(name=>new Promise((resolve,reject)=>{const script=document.createElement('script');script.async=false;script.onload=resolve;script.onerror=reject;script.src=new URL(name,window.logicalClassicSrc).href;document.body.append(script)}))); const dynamicOrder=window.dynamicOrder; const audio=new Audio('./sound.wav'); for(let i=0;i<100&&!audio.getAttribute('src')?.startsWith('blob:');i++) await new Promise(resolve=>setTimeout(resolve,10)); const dynamicMedia=audio.getAttribute('src')?.startsWith('blob:')===true; const workerResult=await new Promise((resolve,reject)=>{const worker=new Worker('./worker.js'); const channel=new MessageChannel(); window.probePorts.add(channel.port1); let data,portValue; const done=()=>{if(data&&portValue!==undefined){worker.terminate();channel.port1.close();resolve({...data,portValue,detached:buffer.byteLength===0})}}; worker.onmessage=e=>{data=e.data;done()}; worker.onerror=()=>reject(new Error('worker failed')); channel.port1.onmessage=e=>{portValue=e.data;done()}; const buffer=new Uint8Array([7,9]).buffer; worker.postMessage({bytes:buffer},[buffer,channel.port2]);}); const moduleWorkerResult=await new Promise((resolve,reject)=>{const worker=new Worker('./worker-module.js',{type:'module'}); const channel=new MessageChannel(); window.probePorts.add(channel.port1); let data,portValue; const done=()=>{if(data&&portValue!==undefined){worker.terminate();channel.port1.close();resolve({...data,portValue,detached:buffer.byteLength===0})}}; worker.onmessage=e=>{if(e.data?.kind==='handler-ready'){worker.postMessage({next:17});return;}data=e.data;done()}; worker.onerror=()=>reject(new Error('module worker failed')); channel.port1.onmessage=e=>{portValue=e.data;done()}; const buffer=new Uint8Array([11,13]).buffer; worker.postMessage({bytes:buffer},[buffer,channel.port2]);}); const moduleEventValue=await new Promise((resolve,reject)=>{const worker=new Worker('./worker-module-event.js',{type:'module'});worker.onmessage=e=>{worker.terminate();resolve(e.data)};worker.onerror=()=>reject(new Error('module listener worker failed'));worker.postMessage(23);}); const moduleImportRejected=await new Promise(resolve=>{const worker=new Worker('./worker-import.js',{type:'module'}); worker.onerror=()=>{worker.terminate();resolve(true)}; worker.onmessage=()=>{worker.terminate();resolve(false)};}); const xhrData=await new Promise((resolve,reject)=>{const xhr=new XMLHttpRequest();xhr.open('GET','./asset.json');xhr.responseType='json';xhr.onload=()=>resolve(xhr.response);xhr.onerror=reject;xhr.send()}); let direct='allowed'; try { await fetch(${JSON.stringify(`${appOrigin}/api/v1/artifacts/bytes/game/build/asset.json`)}); } catch { direct='blocked'; } const runtimeExposed=typeof window.OGMFrameRuntime!=='undefined'; const portLeaked=!!window.portLeaked; for(let i=0;i<200&&(!window.syntheticLoadReached||!window.inlineModule||window.tlaOrder?.length!==3);i++) await new Promise(resolve=>setTimeout(resolve,10)); const resources=document.querySelector('#art').getAttribute('src')?.startsWith('blob:')===true && document.querySelector('link[rel=stylesheet]').href.startsWith('blob:'); const written=await (async()=>{const at=name=>new URL(name,window.logicalClassicSrc).href;const hint=document.createElement('link');hint.rel='modulepreload';hint.href=at('./chunk.js');document.head.append(hint);const chunk=(await import('./chunk.js')).default;const box=document.createElement('div');box.style.setProperty('--art','url("'+at('./title.svg')+'")');box.style.backgroundImage='var(--art)';document.body.append(box);getComputedStyle(box).backgroundImage;const plain=document.createElement('div');document.body.append(plain);Object.assign(plain.style,{backgroundImage:'url("'+at('./plain.svg')+'")'});getComputedStyle(plain).backgroundImage;const sheet=document.createElement('style');sheet.textContent='body::after{content:"";background-image:url("'+at('./sheet.svg')+'")}';document.head.append(sheet);const face=await new FontFace('Probe','url("'+at('./font.ttf')+'")').load();document.fonts.add(face);const decodes=src=>new Promise(resolve=>{const image=new Image();image.onload=()=>resolve(true);image.onerror=()=>resolve(false);image.src=src;});const brokered=async()=>(await Promise.all([box.getAttribute('style'),plain.getAttribute('style'),sheet.textContent].map(css=>decodes(css.split('url("')[1].split('"')[0])))).every(Boolean);for(let i=0;i<200&&!(await brokered());i++)await new Promise(resolve=>setTimeout(resolve,10));await new Promise(resolve=>setTimeout(resolve,200));return {chunk,brokered:await brokered(),font:face.status,violations:window.violations}})(); parent.postMessage({kind:'synthetic-ready',written,order:window.syntheticOrder,documentStates:window.documentStates,value,data,direct,runtimeExposed,portLeaked,resources,dynamicImage,dynamicScript,dynamicOrder,dynamicMedia,workerResult,moduleWorkerResult,moduleEventValue,moduleImportRejected,xhrData,asyncClassic:window.asyncClassic,asyncModule:window.asyncModule,inlineModule:window.inlineModule,tlaOrder:window.tlaOrder},'*'); addEventListener('message',async event => { if(event.source!==parent || event.data?.kind!=='after-signout') return; const result=await fetch('./after.json'); parent.postMessage({kind:'synthetic-revoked',status:result.status},'*'); });`,
      'worker.js': `self.onmessage=async e=>{const bytes=new Uint8Array(e.data.bytes);e.ports[0].postMessage(bytes[1]);try{const response=await fetch('./worker-data.json');const data=await response.json();const outsideBlocked=await fetch('/frame-bootstrap/other/build/worker-denied.json').then(()=>false,()=>true);const crossSiteBlocked=await fetch('https://outside.example.test/worker-denied.json').then(()=>false,()=>true);self.postMessage({first:bytes[0],blocked:typeof importScripts==='undefined'&&typeof XMLHttpRequest==='undefined'&&typeof WebSocket==='undefined',workerScore:data.score,outsideBlocked,crossSiteBlocked});}catch(error){self.postMessage({first:bytes[0],error:String(error)});}};`,
      'worker-data.json': '{"score":84}',
      'worker-module.js': `export const answer=42;await Promise.resolve();let first,port,seen=[];await new Promise(resolve=>{self.onmessage=e=>{if(e.data.bytes){const bytes=new Uint8Array(e.data.bytes);first=bytes[0];port=e.ports[0];port.postMessage(bytes[1]);seen.push(first)}else{seen.push(e.data.next)}if(seen.length===2)resolve()};self.postMessage({kind:'handler-ready'});});const response=await fetch('./worker-data.json');const responseUrl=response.url;const cloneUrl=response.clone().url;const data=await response.json();const shared=await (await fetch('/a/${'a'.repeat(64)}.json')).json();const many=await Promise.all(Array.from({length:9},()=>fetch('./worker-data.json').then(r=>r.json())));self.postMessage({first,answer,workerScore:data.score,sharedScore:shared.score,concurrent:many.length,urlOk:responseUrl.endsWith('/frame-bootstrap/game/${buildId}/worker-data.json')&&cloneUrl===responseUrl,seen,blocked:typeof importScripts==='undefined'&&typeof XMLHttpRequest==='undefined'&&typeof WebSocket==='undefined'});`,
      [`a/${'a'.repeat(64)}.json`]: '{"score":85}',
      'worker-module-event.js': `await Promise.resolve();const discarded=()=>self.postMessage('early');self.onmessage=discarded;self.onmessage=null;self.addEventListener('message',discarded);self.removeEventListener('message',discarded);await Promise.resolve();const message=await new Promise(resolve=>EventTarget.prototype.addEventListener.call(self,'message',resolve,{once:true}));self.postMessage(message.data);`,
      'worker-import.js': `import './dep.js';self.postMessage('unexpected');`,
      'dep.js': 'export const value=42;',
      'dynamic.js': 'window.dynamicScriptLoaded=true;',
      'sound.wav': 'synthetic-audio',
      'ordered-a.js': "window.dynamicOrder.push('a');",
      'ordered-b.js': "window.dynamicOrder.push('b');",
      'asset.json': '{"score":43}',
      'chunk.js': 'export default 7;',
      'title.svg': '<svg xmlns="http://www.w3.org/2000/svg" width="1" height="1"></svg>',
      'plain.svg': '<svg xmlns="http://www.w3.org/2000/svg" width="1" height="1"></svg>',
      'sheet.svg': '<svg xmlns="http://www.w3.org/2000/svg" width="1" height="1"></svg>',
      'font.ttf': readFileSync(new URL('../../../apps/web/design-parity/fonts/Fredoka.ttf', import.meta.url)),
      'style.css': 'body{background-image:url("./pixel.svg")}',
      'pixel.svg': '<svg xmlns="http://www.w3.org/2000/svg" width="1" height="1"></svg>',
    };
    const content = files[requestPath.slice(assetPrefix.length)];
    const type = requestPath.endsWith('.css')
      ? 'text/css'
      : requestPath.endsWith('.svg')
        ? 'image/svg+xml'
        : 'application/octet-stream';
    if (content === undefined) return response.writeHead(404).end();
    const send = () =>
      response
        .writeHead(200, { 'content-type': 'application/octet-stream', 'x-ogm-asset-content-type': type })
        .end(content);
    if (
      requestPath.endsWith('/ordered-a.js') ||
      requestPath.endsWith('/worker.js') ||
      requestPath.endsWith('/worker-module.js')
    )
      setTimeout(send, 150);
    else send();
    return;
  }
  response.writeHead(200, { 'content-type': 'text/html', 'set-cookie': 'session=ok; Path=/; SameSite=Lax' });
  response.end(
    `<!doctype html><body><script>window.gameOrigin=${JSON.stringify(gameOrigin)}</script><script src="/parent.js"></script>`,
  );
});
const games = createServer((request, response) => {
  path = request.url ?? '';
  method = request.method ?? '';
  let body = '';
  request.on('data', (chunk: Buffer) => (body += chunk.toString()));
  request.on('end', () => {
    proof = new URLSearchParams(body).get('proof') ?? '';
    const headers = new Headers();
    for (const [key, value] of Object.entries(request.headers)) {
      if (typeof value === 'string') headers.set(key, value);
    }
    void gamesHost.request(new Request(gameOrigin + path, { method, headers, body })).then(async (result) => {
      result.headers.forEach((value, key) => response.setHeader(key, value));
      response.statusCode = result.status;
      response.end(await result.text());
    });
  });
});
async function listen(server: typeof app): Promise<number> {
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  return (server.address() as { port: number }).port;
}
try {
  gameOrigin = `http://localhost:${await listen(games)}`;
  appOrigin = `http://127.0.0.1:${await listen(app)}`;
  gamesHost = createGamesHost({
    appOrigin,
    root: '/unused',
    workerScript: '/unused',
    version: 'test',
    frameRuntimeSource: runtimeScript,
  });
  const engine = process.argv.includes('--webkit') ? webkit : chromium;
  const browser = await engine.launch({ headless: true, ...(engine === chromium ? { args: ['--disable-gpu'] } : {}) });
  try {
    const page = await browser.newPage();
    page.on('console', (message) => process.stderr.write(`browser ${message.type()}: ${message.text()}\n`));
    page.on('pageerror', (error) => process.stderr.write(`browser error: ${error.message}\n`));
    await page.goto(appOrigin);
    await page
      .waitForFunction(() => (window as unknown as { probeResult?: unknown }).probeResult, null, {
        timeout: 10_000,
      })
      .catch((error: unknown) => {
        throw new Error(
          `Frame probe failed: method=${method}, path=${path}, proof received=${!!proof}; ${String(error)}`,
        );
      });
    const result = await page.evaluate(() => (window as unknown as { probeResult: unknown }).probeResult);
    if (
      JSON.stringify(result) !==
      JSON.stringify({
        kind: 'synthetic-ready',
        written: { chunk: 7, brokered: true, font: 'loaded', violations: [] },
        order: ['classic', 'defer', 'module', 'dom', 'load'],
        documentStates: ['loading', 'interactive', 'interactive', 'interactive', 'complete'],
        value: 42,
        data: { score: 43 },
        direct: 'blocked',
        runtimeExposed: false,
        portLeaked: false,
        resources: true,
        dynamicImage: true,
        dynamicScript: true,
        dynamicOrder: ['a', 'b'],
        dynamicMedia: true,
        workerResult: {
          first: 7,
          blocked: true,
          workerScore: 84,
          outsideBlocked: true,
          crossSiteBlocked: true,
          portValue: 9,
          detached: true,
        },
        moduleWorkerResult: {
          first: 11,
          answer: 42,
          workerScore: 84,
          sharedScore: 85,
          concurrent: 9,
          urlOk: true,
          seen: [11, 17],
          blocked: true,
          portValue: 13,
          detached: true,
        },
        moduleEventValue: 23,
        moduleImportRejected: true,
        xhrData: { score: 43 },
        asyncClassic: true,
        asyncModule: true,
        inlineModule: true,
        tlaOrder: ['first', 'second', 'resolved'],
      })
    )
      throw new Error(JSON.stringify(result));
    if (!(await page.evaluate(() => (window as unknown as { probeHandshake?: boolean }).probeHandshake)))
      throw new Error('Handshake did not complete');
    const location = new URL(path, gameOrigin);
    if (
      method !== 'POST' ||
      location.pathname !== `/frame-bootstrap/game/${buildId}/index.html` ||
      location.searchParams.get('seed') !== '42' ||
      path.includes(proof)
    )
      throw new Error('Proof appeared in URL');
    await page.context().clearCookies();
    await page.evaluate(() => {
      (window as unknown as { probeResult?: unknown }).probeResult = undefined;
      document.querySelector('iframe')!.contentWindow!.postMessage({ kind: 'after-signout' }, '*');
    });
    await page.waitForFunction(() => (window as unknown as { probeResult?: unknown }).probeResult, null, {
      timeout: 10_000,
    });
    const after = await page.evaluate(() => (window as unknown as { probeResult: unknown }).probeResult);
    if (JSON.stringify(after) !== JSON.stringify({ kind: 'synthetic-revoked', status: 404 }))
      throw new Error(JSON.stringify(after));
    console.log(
      `${engine.name()}: opaque cross-site POST bootstrap loaded a synthetic document through the authenticated channel; ${JSON.stringify(result)}`,
    );
  } finally {
    await browser.close();
  }
} finally {
  app.close();
  games.close();
}
