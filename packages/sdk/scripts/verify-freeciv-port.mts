import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

import { JSDOM } from 'jsdom';

import { mountFreecivClient } from '../src/shim-freeciv/index.js';

// Read the pinned patch rather than copying GPL source into the SDK.
const patchPath = process.argv[2];
if (!patchPath) throw new Error('Pass the pinned wasmgame/freeciv.diff as the first argument');
const patch = readFileSync(patchPath, 'utf8');
assert.equal(
  createHash('sha256').update(patch).digest('hex'),
  '3aba181b49ea0108a0eacbcc60ee4c670fa107717fa39a39f494ab922979f4e8',
);

function addedFile(path: string): string {
  const marker = `diff --git a/${path} b/${path}\n`;
  const section = patch.split(marker)[1]?.split('\ndiff --git ')[0];
  if (!section) throw new Error(`Pinned patch does not contain ${path}`);
  return section
    .split('\n')
    .filter((line) => line.startsWith('+') && !line.startsWith('+++'))
    .map((line) => line.slice(1))
    .join('\n');
}

type StubModule = {
  FS: {
    mkdirTree(path: string): void;
    writeFile(path: string, bytes: Uint8Array): void;
    readFile(path: string): Uint8Array;
    unlink(path: string): void;
  };
  wgPipe: { listen(port: number, accept: (port: MessagePort) => void): void };
  wgSaved(path: string): void;
  callMain(args: string[]): void;
  _wg_snapshot(): void;
  onRuntimeInitialized(): void;
};

let accepted: MessagePort | undefined;
let mainArgs: string[] | undefined;
const files = new Map<string, Uint8Array>();
const saves: Uint8Array[] = [];

class ProtocolWorker {
  onmessage: ((event: MessageEvent<unknown>) => void) | null = null;
  onerror: ((event: ErrorEvent) => void) | null = null;
  onmessageerror: ((event: MessageEvent<unknown>) => void) | null = null;
  terminated = false;
  scope: { onmessage?: (event: { data: unknown }) => void; Module?: StubModule; location: { href: string } } = {
    location: { href: 'https://example.invalid/server-worker.js' },
  };

  constructor() {
    const self = this.scope;
    const postMessage = (data: unknown, transfer: Transferable[] = []) => {
      this.onmessage?.({ data: structuredClone(data, { transfer }) } as MessageEvent<unknown>);
    };
    const importScripts = (url: string) => {
      assert.equal(url, 'https://example.invalid/freeciv-server.js');
      const module = self.Module!;
      module.FS = {
        mkdirTree() {},
        writeFile(path, bytes) {
          files.set(path, bytes);
        },
        readFile(path) {
          return Uint8Array.from(files.get(path)!);
        },
        unlink(path) {
          files.delete(path);
        },
      };
      module.callMain = (args) => {
        mainArgs = args;
        module.wgPipe.listen(5556, (port) => {
          accepted = port;
        });
      };
      module._wg_snapshot = () => {
        files.set('/wg/snapshot.sav.gz', new Uint8Array([8, 9]));
        module.wgSaved('/wg/snapshot.sav.gz');
      };
      module.onRuntimeInitialized();
    };
    vm.runInNewContext(addedFile('platforms/emscripten/server-worker.js'), { self, postMessage, importScripts, URL });
  }

  postMessage(data: unknown, transfer: Transferable[] = []) {
    this.scope.onmessage?.({ data: structuredClone(data, { transfer }) });
  }

  terminate() {
    this.terminated = true;
    accepted?.close();
  }
}

// Exercise the pinned client socket handler without running the compiled client or server.
const pipe = addedFile('platforms/emscripten/wgpipe.js');
const start = pipe.indexOf('    attach(sock, port) {');
const end = pipe.indexOf('    ops: {', start);
if (start < 0 || end < 0) throw new Error('Pinned wgpipe attach handler not found');
const wgpipe = {
  wakes: 0,
  wake() {
    this.wakes++;
  },
};
vm.runInNewContext(`Object.assign(WGPIPE, { ${pipe.slice(start, end)} });`, { WGPIPE: wgpipe });
const socket: { closed?: boolean; recv_queue: Uint8Array[] } = { recv_queue: [] };
const engine = wgpipe as typeof wgpipe & { attach(socket: typeof socket, port: MessagePort): void };

let worker: ProtocolWorker | undefined;
const source = new Uint8Array([1, 2, 3]);
const restore = new Uint8Array([6, 7]);
const resumePath = '/wg/resume.sav.gz';
// JSDOM does not execute or fetch the script. Supply the pinned build's client API by hand.
const dom = new JSDOM('<canvas></canvas>', { url: 'https://example.invalid/' });
const canvas = dom.window.document.querySelector('canvas')!;
const client = mountFreecivClient({
  canvas,
  clientScriptUrl: '/freeciv-sdl2.js',
  createWorker: () => {
    worker = new ProtocolWorker();
    return worker as unknown as Worker;
  },
  files: { '/data/demo': source },
  restore,
  maxFilesBytes: 100,
  maxSaveBytes: 100,
  onSave: (bytes) => saves.push(bytes),
  onError: (error) => {
    throw error;
  },
});

try {
  assert.equal(dom.window.document.querySelector('script')?.src, 'https://example.invalid/freeciv-sdl2.js');
  const { Module: module } = dom.window as unknown as {
    Module: Pick<StubModule, 'callMain' | 'onRuntimeInitialized'> & {
      FS: Pick<StubModule['FS'], 'mkdirTree' | 'writeFile'>;
      canvas: HTMLCanvasElement;
      wgStartServer(args: string[]): boolean;
      wgPipe: { connect(port: number): MessagePort | null };
    };
  };
  assert.equal(module.canvas, canvas);
  const clientFiles = new Map<string, Uint8Array>();
  module.FS = {
    mkdirTree() {},
    writeFile(path, bytes) {
      clientFiles.set(path, bytes);
    },
  };
  module.callMain = (args) => {
    assert.deepEqual(args, ['--file', resumePath]);
    assert.deepEqual([...clientFiles.get('/data/demo')!], [1, 2, 3]);
    assert.deepEqual([...clientFiles.get(resumePath)!], [6, 7]);
    // The pinned client forwards --file to the local worker when it starts the server.
    assert.equal(module.wgStartServer(args), true);
  };
  module.onRuntimeInitialized();
  const clientPort = module.wgPipe.connect(5556);
  assert.ok(clientPort);
  await client.started;
  assert.deepEqual(mainArgs, ['--file', resumePath]);
  assert.deepEqual([...files.get('/data/demo')!], [1, 2, 3]);
  assert.deepEqual([...files.get(resumePath)!], [6, 7]);
  assert.deepEqual([...source], [1, 2, 3]);
  assert.deepEqual([...restore], [6, 7]);
  assert.ok(accepted);
  engine.attach(socket, clientPort);
  const received = new Promise<void>((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error('Timed out waiting for the test packet')), 2000);
    clientPort.addEventListener(
      'message',
      () => {
        clearTimeout(timeout);
        resolve();
      },
      { once: true },
    );
  });
  accepted.postMessage(new Uint8Array([4, 5]).buffer);
  await received;
  assert.deepEqual([...socket.recv_queue[0]!], [4, 5]);
  assert.equal(client.requestSnapshot(), true);
  assert.deepEqual(
    saves.map((bytes) => [...bytes]),
    [[8, 9]],
  );
  const wakes = wgpipe.wakes;
  client.dispose();
  assert.equal(socket.closed, true);
  assert.equal(wgpipe.wakes, wakes + 1);
  assert.equal(worker!.terminated, true);
  console.log('PASS Freeciv client launch, restore file handoff, and pinned worker and socket glue with a fake engine');
} finally {
  client.dispose();
  dom.window.close();
}
