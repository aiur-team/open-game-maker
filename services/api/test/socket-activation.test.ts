import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { get } from 'node:http';
import { createInterface } from 'node:readline';

import { afterEach, describe, expect, it } from 'vitest';

import { listenOn } from '../src/app/listen.js';

const dist = (file: string) => new URL(`../dist/app/${file}`, import.meta.url).href;

// Stands in for systemd: owns the listening socket on fd 3 and starts one API generation per stdin line, exporting
// LISTEN_PID for the exec'd process the way systemd does.
const HOLDER = `
import os, socket, subprocess, sys
s = socket.socket()
s.bind(('127.0.0.1', 0))
s.listen(128)
if s.fileno() != 3:
    os.dup2(s.fileno(), 3)
os.set_inheritable(3, True)
print(s.getsockname()[1], flush=True)
for line in sys.stdin:
    subprocess.Popen(['sh', '-c', 'LISTEN_PID=$$ LISTEN_FDS=1 LISTEN_FDNAMES=internal exec "$@"', 'sh', *sys.argv[1:], line.strip(), str(s.getsockname()[1])], pass_fds=(3,))
`;

// One API generation: the real listen and shutdown code around a handler where /slow takes 800 ms.
const GENERATION = `
const { createServer } = await import('node:http');
const { listenOn } = await import(${JSON.stringify(dist('listen.js'))});
const { shutdown } = await import(${JSON.stringify(dist('shutdown.js'))});
const tag = process.argv[1];
const say = (event) => process.stdout.write(JSON.stringify({ tag, pid: process.pid, event }) + '\\n');
const server = createServer((request, response) => {
  say('request ' + request.url);
  setTimeout(() => response.end(tag), request.url === '/slow' ? 800 : 0);
});
// Binding the holder's port instead of using the inherited socket fails the generation.
const configuredPort = Number(process.argv[2]) + (tag === 'mismatch' ? 1 : 0);
const mode = listenOn(server, 'internal', configuredPort, '127.0.0.1', {
  onMismatch: () => { say('mismatch'); process.exit(1); },
});
server.once('listening', () => say('listening ' + mode));
process.once('SIGTERM', () => void shutdown({
  stop: () => {},
  drains: () => ({}),
  servers: [server],
  close: () => {},
  log: (line) => say(line.event),
  exit: (code) => { say('exit ' + code); process.exit(code); },
}));
`;

interface Line {
  tag?: string;
  pid?: number;
  event?: string;
  port?: number;
}

function request(port: number, path: string): Promise<{ status: number; body: string }> {
  return new Promise((resolve, reject) => {
    get({ host: '127.0.0.1', port, path, agent: false }, (response) => {
      let body = '';
      response.setEncoding('utf8');
      response.on('data', (chunk: string) => (body += chunk));
      response.on('end', () => resolve({ status: response.statusCode ?? 0, body }));
    }).on('error', reject);
  });
}

let holder: ChildProcessWithoutNullStreams | undefined;
const pids: number[] = [];

afterEach(() => {
  for (const pid of pids.splice(0)) {
    try {
      process.kill(pid, 'SIGKILL');
    } catch {
      // already exited
    }
  }
  holder?.kill('SIGKILL');
  holder = undefined;
});

describe('API socket activation (#2377)', () => {
  it('finishes the in-flight request, exits promptly on SIGTERM, and the next process serves the queued request', async () => {
    holder = spawn('python3', ['-c', HOLDER, process.execPath, '--input-type=module', '-e', GENERATION]);
    const lines: Line[] = [];
    const waiters: { match: (line: Line) => boolean; resolve: (line: Line) => void }[] = [];
    createInterface({ input: holder.stdout }).on('line', (text) => {
      const line: Line = /^\d+$/.test(text) ? { port: Number(text) } : (JSON.parse(text) as Line);
      lines.push(line);
      if (line.pid) pids.push(line.pid);
      for (const waiter of [...waiters])
        if (waiter.match(line)) {
          waiters.splice(waiters.indexOf(waiter), 1);
          waiter.resolve(line);
        }
    });
    let stderr = '';
    holder.stderr.on('data', (chunk: Buffer) => (stderr += chunk.toString()));
    const waitFor = (match: (line: Line) => boolean) =>
      new Promise<Line>((resolve, reject) => {
        const seen = lines.find(match);
        if (seen) return resolve(seen);
        const timer = setTimeout(() => reject(new Error(`timed out; stderr: ${stderr}`)), 5_000);
        waiters.push({ match, resolve: (line) => (clearTimeout(timer), resolve(line)) });
      });
    const on = (tag: string, event: string) => (line: Line) => line.tag === tag && line.event === event;

    const { port } = await waitFor((line) => line.port !== undefined);
    holder.stdin.write('a\n');
    const a = await waitFor(on('a', 'listening systemd'));

    const slow = request(port!, '/slow');
    await waitFor(on('a', 'request /slow'));
    const signalledAt = Date.now();
    process.kill(a.pid!, 'SIGTERM');
    await waitFor(on('a', 'shutdown_started'));
    // The old process has stopped accepting and no new one runs yet: this connection waits in the kernel backlog.
    const queued = request(port!, '/queued');
    await waitFor(on('a', 'exit 0'));
    expect(Date.now() - signalledAt).toBeLessThan(2_000);
    expect(await slow).toEqual({ status: 200, body: 'a' });
    expect(lines.some(on('a', 'request /queued'))).toBe(false);

    holder.stdin.write('b\n');
    expect(await queued).toEqual({ status: 200, body: 'b' });
    expect(lines.some(on('b', 'listening systemd'))).toBe(true);
  }, 15_000);

  it('exits before accepting requests when an inherited listener uses the wrong port', async () => {
    holder = spawn('python3', ['-c', HOLDER, process.execPath, '--input-type=module', '-e', GENERATION]);
    const lines: Line[] = [];
    let portReady: (port: number) => void = () => {};
    const port = new Promise<number>((resolve) => (portReady = resolve));
    const mismatch = new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('mismatched listener did not exit')), 5_000);
      createInterface({ input: holder!.stdout }).on('line', (text) => {
        if (/^\d+$/.test(text)) {
          portReady(Number(text));
          return;
        }
        const line = JSON.parse(text) as Line;
        lines.push(line);
        if (line.pid) pids.push(line.pid);
        if (line.event === 'mismatch') {
          clearTimeout(timer);
          resolve();
        }
      });
    });
    let served = false;
    const pending = get({ host: '127.0.0.1', port: await port, path: '/queued', agent: false });
    pending.on('response', () => (served = true));
    pending.on('error', () => {});
    await new Promise<void>((resolve) => pending.on('socket', (socket) => socket.once('connect', resolve)));
    holder.stdin.write('mismatch\n');
    await mismatch;
    expect(served).toBe(false);
    expect(lines.some((line) => line.event?.startsWith('listening'))).toBe(false);
    expect(lines.some((line) => line.event?.startsWith('request'))).toBe(false);
    pending.destroy();
  });
});

describe('listenOn', () => {
  const recorder = () => {
    const calls: unknown[][] = [];
    const listeners: (() => void)[] = [];
    const address = { port: 8788, address: '127.0.0.1' };
    return {
      calls,
      listeners,
      address,
      server: {
        listen: (...args: unknown[]) => calls.push(args),
        once: (_event: string, listener: () => void) => listeners.push(listener),
        address: () => address,
      } as never,
    };
  };

  it('uses the descriptor systemd passed under the name', () => {
    const { calls, server } = recorder();
    const env = { LISTEN_PID: '42', LISTEN_FDS: '2', LISTEN_FDNAMES: 'internal:public' };
    expect(listenOn(server, 'public', 8788, '127.0.0.1', { env, pid: 42 })).toBe('systemd');
    expect(calls).toEqual([[{ fd: 4 }]]);
  });

  it('binds the port itself without sockets for this process or under this name', () => {
    for (const env of [
      {},
      { LISTEN_PID: '7', LISTEN_FDS: '1', LISTEN_FDNAMES: 'internal' },
      { LISTEN_PID: '42', LISTEN_FDS: '1', LISTEN_FDNAMES: 'public' },
      { LISTEN_PID: '42', LISTEN_FDS: '1', LISTEN_FDNAMES: 'public:internal' },
    ]) {
      const { calls, server } = recorder();
      expect(listenOn(server, 'internal', 8787, '127.0.0.1', { env, pid: 42 })).toBe('bound');
      expect(calls).toEqual([[8787, '127.0.0.1']]);
    }
  });

  it('rejects a swapped inherited port before the internal listener can serve', () => {
    const { listeners, server } = recorder();
    const env = { LISTEN_PID: '42', LISTEN_FDS: '2', LISTEN_FDNAMES: 'internal:public' };
    const mismatch = (actual: number | undefined): never => {
      throw new Error(`refused ${actual}`);
    };
    listenOn(server, 'internal', 8787, '127.0.0.1', { env, pid: 42, onMismatch: mismatch });
    expect(() => listeners[0]!()).toThrow('refused 8788');
  });

  it('rejects an inherited listener bound outside loopback even on the expected port', () => {
    const { listeners, address, server } = recorder();
    address.address = '0.0.0.0';
    const env = { LISTEN_PID: '42', LISTEN_FDS: '1', LISTEN_FDNAMES: 'internal' };
    const mismatch = (): never => {
      throw new Error('refused non-loopback');
    };
    listenOn(server, 'internal', 8788, '127.0.0.1', { env, pid: 42, onMismatch: mismatch });
    expect(() => listeners[0]!()).toThrow('refused non-loopback');
  });
});
