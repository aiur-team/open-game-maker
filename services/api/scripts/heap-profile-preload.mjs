import { appendFileSync, readFileSync, writeFileSync } from 'node:fs';
import { getHeapSpaceStatistics } from 'node:v8';
import { pathToFileURL } from 'node:url';
import { join } from 'node:path';
import { Session } from 'node:inspector';
import net from 'node:net';
import { isMainThread } from 'node:worker_threads';

if (isMainThread) {
  // The API runs in an unshared network namespace. Bridge only the replay's
  // explicitly named endpoints over private Unix sockets in the scratch directory.
  const replay = JSON.parse(readFileSync('replay-config.json', 'utf8'));
  const socketPaths = new Map(Object.entries(replay.sockets));
  const connect = net.Socket.prototype.connect;
  net.Socket.prototype.connect = function (...args) {
    const target = Array.isArray(args[0]) ? args[0][0] : args[0];
    const host = typeof target === 'object' && target !== null ? (target.host ?? target.hostname) : args[1];
    const port = typeof target === 'object' && target !== null ? target.port : target;
    const path = socketPaths.get(String(port));
    if (
      !path ||
      typeof target === 'string' ||
      target?.path ||
      (host && !['127.0.0.1', '::1', 'localhost'].includes(host))
    ) {
      throw new Error('Heap replay only permits its own loopback endpoints');
    }
    const callback = args.find((arg) => typeof arg === 'function') ?? (Array.isArray(args[0]) ? args[0][1] : undefined);
    return connect.call(this, { path }, callback);
  };
  const listen = net.Server.prototype.listen;
  net.Server.prototype.listen = function (...args) {
    const target = args[0];
    const port = typeof target === 'object' && target !== null ? target.port : target;
    const path = socketPaths.get(String(port));
    if (!path) throw new Error('Heap replay only permits its own servers');
    const callback = args.find((arg) => typeof arg === 'function');
    return listen.call(this, { path }, callback);
  };
  // The production catalogue is loaded asynchronously at startup. A 401 from the
  // public endpoint only establishes that HTTP is listening, not that it is warm.
  if (replay.root)
    void (async () => {
      const module = await import(pathToFileURL(join(replay.root, 'services/api/dist/catalog/production.js')));
      while (!(await module.productionCatalog())) await new Promise((done) => setTimeout(done, 1000));
      writeFileSync(join(replay.output, 'catalog-ready'), '', { mode: 0o600 });
    })();
  if (replay.output) {
    // A full heap snapshot needs about its heap size again in free memory, which the
    // host cannot spare at production scale. Sample live allocations from boot instead.
    const inspector = new Session();
    inspector.connect();
    inspector.post('HeapProfiler.startSampling', { samplingInterval: 32768 });
    // Usage every 30 s gives the heapUsed slope between captures without forcing a GC.
    const started = Date.now();
    setInterval(() => {
      const { heapUsed, rss, external, arrayBuffers } = process.memoryUsage();
      appendFileSync(
        `${replay.output}/usage.jsonl`,
        `${JSON.stringify({ seconds: Math.round((Date.now() - started) / 1000), heapUsed, rss, external, arrayBuffers })}\n`,
      );
    }, 30000).unref();
    let count = 0;
    let capturing = false;
    const control = net.createServer((socket) => {
      if (capturing) {
        socket.destroy();
        return;
      }
      capturing = true;
      const fail = (error) => {
        console.error('Heap capture failed:', error?.code ?? error?.name ?? 'unknown');
        socket.destroy();
        capturing = false;
      };
      inspector.post('HeapProfiler.collectGarbage', (error) => {
        if (error) return fail(error);
        const number = ++count;
        try {
          // Record usage before the profile is serialized so a failed capture keeps it.
          const { heapUsed, heapTotal, rss, external, arrayBuffers } = process.memoryUsage();
          const spaces = getHeapSpaceStatistics().map(({ space_name, space_used_size }) => ({
            space: space_name,
            used: space_used_size,
          }));
          appendFileSync(
            `${replay.output}/measurements.jsonl`,
            `${JSON.stringify({ number, heapUsed, heapTotal, rss, external, arrayBuffers, spaces })}\n`,
          );
        } catch (error) {
          return fail(error);
        }
        inspector.post('HeapProfiler.getSamplingProfile', (error, result) => {
          try {
            if (error) throw error;
            writeFileSync(`${replay.output}/heap-${number}.heapprofile`, JSON.stringify(result.profile), {
              mode: 0o600,
            });
            socket.end('ok');
            capturing = false;
          } catch (error) {
            fail(error);
          }
        });
      });
    });
    listen.call(control, { path: 'snapshot.sock' });
  }
}
