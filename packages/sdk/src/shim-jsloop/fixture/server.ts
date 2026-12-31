import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { extname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { env } from 'node:process';

import { jsloopStage } from '../stage.js';
import { originalFiles, signalDrift, signalStorage, sourceDir } from './config.js';

const port = Number(env.SDK_JSLOOP_TEST_PORT ?? 4194);
const origin = `http://127.0.0.1:${port}`;
const gamesPort = port + 1;
const gamesOrigin = `http://127.0.0.1:${gamesPort}`;
const root = await mkdtemp(join(tmpdir(), 'signal-drift-'));
const { config, pins } = await signalDrift(join(root, 'draft'));
const staged = await jsloopStage.stage(config, pins);
const stored = await signalDrift(join(root, 'stored'), sourceDir, true);
const stagedStorage = await jsloopStage.stage(stored.config, stored.pins);
const probeSource = join(root, 'worker-source');
await cp(sourceDir, probeSource, { recursive: true });
const game = join(probeSource, 'game.js');
await writeFile(
  game,
  `${await readFile(game, 'utf8')}
const probe = new Worker(new URL('./probe.js', import.meta.url), { type: 'module' });
const received = [];
probe.onmessage = (event) => received.push(event.data);
globalThis.__signalWorker = { received, send: (id) => probe.postMessage(id) };`,
);
await writeFile(join(probeSource, 'probe.js'), 'self.onmessage = (event) => self.postMessage(event.data);');
const withWorker = await signalDrift(join(root, 'worker'), probeSource, false, [...originalFiles, 'probe.js']);
const stagedWorker = await jsloopStage.stage(
  {
    ...withWorker.config,
    workers: { probe: 'probe.js' },
    transforms: withWorker.config.transforms.map((profile) => ({
      ...profile,
      expect: { ...profile.expect, worker: 1 },
      workers: { './probe.js': 'probe' },
    })),
  },
  withWorker.pins,
);
const stages = new Map([
  ['/draft/', { output: config.outputDir, files: new Set(staged.outputs.map(({ path }) => path)) }],
  ['/stored/', { output: stored.config.outputDir, files: new Set(stagedStorage.outputs.map(({ path }) => path)) }],
  ['/worker/', { output: withWorker.config.outputDir, files: new Set(stagedWorker.outputs.map(({ path }) => path)) }],
]);
const host = await readFile(new URL('./host.js', import.meta.url));
const hostRuntime = await build({
  stdin: {
    contents: `export { HostBridge } from '../../../../host/src/bridge.ts';
export { hostAudioOutput } from '../../../../host/src/audio-output.ts';
export { packImportedSave, unpackImportedSave } from '@ogm/contracts/browser';
export const signalStorage = ${JSON.stringify(signalStorage)};`,
    resolveDir: fileURLToPath(new URL('.', import.meta.url)),
    loader: 'ts',
  },
  bundle: true,
  write: false,
  format: 'esm',
  platform: 'browser',
  logLevel: 'silent',
});
const types: Record<string, string> = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css' };
const injection = await build({
  entryPoints: [fileURLToPath(new URL('../../../../../services/games-host/src/audio-output.ts', import.meta.url))],
  bundle: true,
  write: false,
  format: 'esm',
  platform: 'node',
  logLevel: 'silent',
});
const { AUDIO_OUTPUT, AUDIO_OUTPUT_FILE } = (await import(
  `data:text/javascript;base64,${Buffer.from(injection.outputFiles[0]!.contents).toString('base64')}`
)) as { AUDIO_OUTPUT: string; AUDIO_OUTPUT_FILE: string };

async function handle(req: IncomingMessage, res: ServerResponse) {
  try {
    const url = new URL(req.url ?? '/', origin);
    const path = url.pathname;
    if (path === '/') {
      const mirrored = url.searchParams.get('mirror') === '1';
      const save = url.searchParams.get('save') === '1';
      const worker = url.searchParams.get('worker') === '1';
      const button = mirrored
        ? '<button id="mirror-gesture" style="position:fixed; z-index:1">Start host audio</button>'
        : '';
      const gamePath = worker ? '/worker/index.html' : save ? '/stored/index.html?storage' : '/draft/index.html';
      const source = `${gamesOrigin}${gamePath}${mirrored ? '?audioOutput=host' : ''}`;
      res.writeHead(200, { 'Content-Type': 'text/html' });
      res.end(
        `<!doctype html><title>Signal Drift fixture host</title><script type="module" src="/host.js"></script>${button}<iframe title="Signal Drift" data-src="${source}" sandbox="allow-scripts allow-pointer-lock" allow="autoplay *" style="position:fixed; inset:0; border:none; width:100%; height:100%"></iframe>`,
      );
      return;
    }
    if (path === '/host.js') {
      res.writeHead(200, { 'Content-Type': 'text/javascript' });
      res.end(host);
      return;
    }
    if (path.endsWith('/csp-watch.js')) {
      res.writeHead(200, { 'Content-Type': 'text/javascript', 'Access-Control-Allow-Origin': '*' });
      const workers = path.startsWith('/worker/')
        ? `const NativeWorker = window.Worker;
window.__signalWorkerProbe = { messages: 0, terminated: 0 };
const stagedWorkers = new WeakSet();
window.Worker = class extends NativeWorker {
  constructor(...args) {
    super(...args);
    if (args[1]?.type !== 'classic') return;
    stagedWorkers.add(this);
    this.addEventListener('message', (event) => {
      if (event.isTrusted) window.__signalWorkerProbe.messages++;
    }, true);
  }
  terminate() {
    if (stagedWorkers.has(this)) window.__signalWorkerProbe.terminated++;
    super.terminate();
  }
};`
        : '';
      res.end(
        `window.addEventListener('securitypolicyviolation', (event) => parent.postMessage({ csp: event.blockedURI, directive: event.effectiveDirective }, new URL(document.referrer).origin));\n${workers}`,
      );
      return;
    }
    if (path === '/host-runtime.js' || path === `/draft/${AUDIO_OUTPUT_FILE}`) {
      res.writeHead(200, { 'Content-Type': 'text/javascript', 'Access-Control-Allow-Origin': '*' });
      res.end(path === '/host-runtime.js' ? hostRuntime.outputFiles[0]!.contents : AUDIO_OUTPUT);
      return;
    }
    const prefix = [...stages.keys()].find((candidate) => path.startsWith(candidate));
    const stage = prefix && stages.get(prefix);
    const file = prefix ? path.slice(prefix.length) : '';
    if (!stage || !stage.files.has(file)) {
      res.writeHead(404).end();
      return;
    }
    res.writeHead(200, {
      'Content-Type': types[extname(file)] ?? 'application/octet-stream',
      'Access-Control-Allow-Origin': '*',
      'Content-Security-Policy': `default-src 'none'; script-src ${gamesOrigin}; style-src ${gamesOrigin} 'unsafe-inline'; worker-src blob:; sandbox allow-scripts allow-pointer-lock`,
    });
    const contents = await readFile(join(stage.output, file));
    if (file === 'index.html') {
      const monitor = '<script src="./csp-watch.js"></script>';
      const audio =
        url.searchParams.get('audioOutput') === 'host' ? `<script src="./${AUDIO_OUTPUT_FILE}"></script>` : '';
      res.end(contents.toString('utf8').replace('<head>', `<head>${monitor}${audio}`));
    } else {
      res.end(contents);
    }
  } catch {
    res.writeHead(500).end();
  }
}
const server = createServer(handle);
const gamesServer = createServer(handle);
server.listen(port, '127.0.0.1');
gamesServer.listen(gamesPort, '127.0.0.1');
for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => {
    gamesServer.close();
    server.close(() => {
      void rm(root, { recursive: true, force: true });
    });
  });
}
