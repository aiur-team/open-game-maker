import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

const sourcePath = process.argv[2];
assert.ok(sourcePath, 'Provide the pinned webshims proxy.js path');
const source = readFileSync(sourcePath, 'utf8');

function loadProxy() {
  const connections = [];
  const scope = {
    WebSocket: class {
      constructor(url) {
        connections.push(url);
        if (!url) queueMicrotask(() => this.onclose());
      }

      close() {
        this.onclose = null;
      }
    },
  };
  scope.self = scope;
  runInNewContext(source, scope, sourcePath);
  return { scope, connections };
}

const offline = loadProxy();
const offlineLink = new offline.scope.ProxyLink(30000, true);
let offlineClosed = false;
offlineLink.onclose = () => {
  offlineClosed = true;
};
await new Promise(setImmediate);
assert.equal(offlineClosed, false, 'Unconfigured UDP reported a proxy shutdown');
assert.deepEqual(offline.connections, [], 'Unconfigured UDP tried to open a proxy connection');
offlineLink.sendto(new Uint8Array(1), '127.0.0.1', 30001);
assert.equal(offlineLink.userBuffer.length, 0, 'Unconfigured UDP buffered a proxy packet');
offlineLink.close();

const proxyUrl = 'wss://spike.test/proxy';
const configuredUdp = loadProxy();
configuredUdp.scope.proxyUrl = proxyUrl;
new configuredUdp.scope.ProxyLink(30000, true);
assert.deepEqual(configuredUdp.connections, [proxyUrl], 'Configured UDP skipped proxy activation');

const configuredTcp = loadProxy();
configuredTcp.scope.proxyUrl = proxyUrl;
const tcp = new configuredTcp.scope.ProxyLink(30000, false);
assert.deepEqual(configuredTcp.connections, [], 'TCP connected before connect()');
tcp.connect('127.0.0.1', 30001);
assert.deepEqual(configuredTcp.connections, [proxyUrl], 'Configured TCP skipped proxy activation');
